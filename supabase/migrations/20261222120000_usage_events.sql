-- Anonymous usage events, to see where people leave setup. A row holds a random
-- id made on the phone, never the account, and only fixed choices and numbers.
-- The app can add rows through record_usage_events and can't read any.
create table if not exists public.usage_events (
  id uuid primary key,
  install_id uuid not null,
  name text not null check (name ~ '^[a-z][a-z0-9_]{0,47}$'),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  platform text not null check (platform in ('ios', 'android', 'web')),
  app_version text not null check (char_length(app_version) between 1 and 20),
  -- The phone's clock, so it can be wrong. received_at is ours.
  occurred_at timestamptz not null,
  received_at timestamptz not null default now()
);

create index if not exists usage_events_name_occurred_at_idx
on public.usage_events (name, occurred_at desc);

create index if not exists usage_events_install_id_idx
on public.usage_events (install_id);

-- No policies on purpose: only the dashboard and the function below get in.
alter table public.usage_events enable row level security;
revoke all on table public.usage_events from public, anon, authenticated;

-- Works signed out, because setup comes before any account.
create or replace function public.record_usage_events(
  install_id_input uuid,
  platform_input text,
  app_version_input text,
  events_input jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer;
begin
  if jsonb_typeof(events_input) is distinct from 'array' then
    raise exception 'events_input must be a list' using errcode = '22023';
  end if;

  if jsonb_array_length(events_input) > 50 then
    raise exception 'At most 50 events at once' using errcode = '22023';
  end if;

  -- A repeated id is the same event sent again after a lost answer.
  insert into public.usage_events (id, install_id, name, payload, platform, app_version, occurred_at)
  select
    (event.value ->> 'id')::uuid,
    install_id_input,
    event.value ->> 'name',
    coalesce(event.value -> 'payload', '{}'::jsonb),
    platform_input,
    app_version_input,
    (event.value ->> 'occurred_at')::timestamptz
  from jsonb_array_elements(events_input) as event(value)
  -- Skips an event with anything that could be a name or a note.
  where (
    select count(*) <= 12 and coalesce(bool_and(
      field.key ~ '^[a-zA-Z]{1,40}$'
      and case jsonb_typeof(field.value)
        when 'number' then true
        when 'boolean' then true
        when 'string' then (field.value #>> '{}') ~ '^[a-z][a-z0-9_]{0,31}$'
        else false
      end
    ), true)
    from jsonb_each(coalesce(event.value -> 'payload', '{}'::jsonb)) as field(key, value)
  )
  on conflict (id) do nothing;

  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

revoke all on function public.record_usage_events(uuid, text, text, jsonb) from public;
grant execute on function public.record_usage_events(uuid, text, text, jsonb) to anon, authenticated;

-- Where people leave setup, per app version. Open it in the dashboard's Table
-- Editor. "reached" counts everyone who got this far or further, so an optional
-- page that was skipped doesn't look like a drop.
create or replace view public.setup_funnel
with (security_invoker = true)
as
with steps (step_order, step) as (
  values
    (1, 'welcome'),
    (2, 'how'),
    (3, 'permissions'),
    (4, 'account'),
    (5, 'routine'),
    (6, 'schedule'),
    (7, 'proof_code'),
    (8, 'saved')
),
installs as (
  select distinct on (install_id) install_id, app_version
  from public.usage_events
  where name = 'onboarding_started'
  order by install_id, occurred_at
),
furthest as (
  select installs.install_id, installs.app_version, coalesce(max(steps.step_order), 1) as step_order
  from installs
  left join public.usage_events events
    on events.install_id = installs.install_id
    and events.name in ('setup_step_viewed', 'recurring_checkpoint_saved')
  left join steps
    on steps.step = case events.name
      when 'recurring_checkpoint_saved' then 'saved'
      else events.payload ->> 'step'
    end
  group by installs.install_id, installs.app_version
)
select
  furthest.app_version,
  steps.step_order,
  steps.step,
  count(*) filter (where furthest.step_order >= steps.step_order) as reached,
  -- For 'saved' these are the people who finished.
  count(*) filter (where furthest.step_order = steps.step_order) as stopped_here
from steps
cross join furthest
group by furthest.app_version, steps.step_order, steps.step
order by furthest.app_version, steps.step_order;

revoke all on table public.setup_funnel from public, anon, authenticated;
