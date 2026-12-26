-- Lets the server put the Lock Screen card up when nobody opened the app. iOS gives
-- each phone a token for starting one, and the minute job sends to it through Apple.

create table if not exists public.live_activity_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  start_token text not null unique
    check (start_token ~ '^[0-9a-f]+$' and length(start_token) between 32 and 512),
  -- Which of Apple's two servers knows the token. It depends on how the app was signed.
  environment text not null check (environment in ('development', 'production')),
  updated_at timestamptz not null default now()
);

create index if not exists live_activity_tokens_user_id_idx
on public.live_activity_tokens (user_id);

-- One row per phone and run, written before anything is sent. A second try finds it, so
-- no run gets two cards.
create table if not exists public.live_activity_deliveries (
  token_id uuid not null references public.live_activity_tokens (id) on delete cascade,
  alarm_id text not null,
  scheduled_for timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (token_id, alarm_id, scheduled_for)
);

create index if not exists live_activity_deliveries_scheduled_for_idx
on public.live_activity_deliveries (scheduled_for);

-- People can see their own phones. Adding and removing one goes through the functions below,
-- and deliveries are for the server only.
alter table public.live_activity_tokens enable row level security;
alter table public.live_activity_deliveries enable row level security;
revoke all on table public.live_activity_tokens from public, anon, authenticated;
revoke all on table public.live_activity_deliveries from public, anon, authenticated;
grant select on table public.live_activity_tokens to authenticated;
grant all on table public.live_activity_tokens to service_role;
grant all on table public.live_activity_deliveries to service_role;

drop policy if exists "live_activity_tokens_select_self" on public.live_activity_tokens;
create policy "live_activity_tokens_select_self"
on public.live_activity_tokens
for select
to authenticated
using (user_id = auth.uid());

-- A phone has one token at a time, so a new one replaces `previous_token_input`. When
-- someone else signs in on the phone, the token moves to them.
create or replace function public.register_live_activity_token(
  start_token_input text,
  environment_input text,
  previous_token_input text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to register this phone.';
  end if;

  -- What the last person was sent says nothing about the next one's runs.
  delete from public.live_activity_tokens
  where (start_token = previous_token_input and start_token <> start_token_input and user_id = auth.uid())
    or (start_token = start_token_input and user_id <> auth.uid());

  insert into public.live_activity_tokens (user_id, start_token, environment)
  values (auth.uid(), start_token_input, environment_input)
  on conflict (start_token) do update
  set environment = excluded.environment,
      updated_at = now();

  -- Nobody has more phones than this, and made-up tokens would hold up everyone else's cards.
  delete from public.live_activity_tokens
  where id in (
    select tokens.id
    from public.live_activity_tokens tokens
    where tokens.user_id = auth.uid()
    order by (tokens.start_token = start_token_input) desc, tokens.updated_at desc
    offset 10
  );
end;
$$;

revoke all on function public.register_live_activity_token(text, text, text) from public, anon;
grant execute on function public.register_live_activity_token(text, text, text) to authenticated;

-- A function, because a plain delete would put the token in a web address.
create or replace function public.unregister_live_activity_token(start_token_input text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.live_activity_tokens
  where start_token = start_token_input
    and user_id = auth.uid();
$$;

revoke all on function public.unregister_live_activity_token(text) from public, anon;
grant execute on function public.unregister_live_activity_token(text) to authenticated;

-- The app put the card up itself, so the server leaves this run alone on this phone.
create or replace function public.note_live_activity_shown(
  start_token_input text,
  alarm_id_input text,
  scheduled_for_input timestamptz
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.live_activity_deliveries (token_id, alarm_id, scheduled_for)
  select tokens.id, alarms.id, scheduled_for_input
  from public.live_activity_tokens tokens
  join public.user_alarms alarms on alarms.user_id = tokens.user_id and alarms.id = alarm_id_input
  where tokens.start_token = start_token_input
    and tokens.user_id = auth.uid()
    and scheduled_for_input between now() - interval '1 day' and now() + interval '1 day'
  on conflict do nothing;
$$;

revoke all on function public.note_live_activity_shown(text, text, timestamptz) from public, anon;
grant execute on function public.note_live_activity_shown(text, text, timestamptz) to authenticated;

-- The cards to send now, each already written down as sent. Like the app, it picks one
-- checkpoint per person: the earliest open one, else the earliest about to open.
create or replace function public.claim_live_activity_starts(
  lead_seconds_input integer,
  batch_size_input integer default 100
)
returns table (
  token_id uuid,
  start_token text,
  environment text,
  token_updated_at timestamptz,
  alarm jsonb
)
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.live_activity_deliveries
  where scheduled_for < now() - interval '2 days';

  return query
  with chosen as (
    select distinct on (alarms.user_id) alarms.*
    from public.user_alarms alarms
    where alarms.is_active
      and alarms.scheduled_for <= now() + make_interval(secs => lead_seconds_input)
      and alarms.scheduled_for > now() - interval '1 day'
      and alarms.scheduled_for + make_interval(secs => alarms.grace_period_seconds) > now()
      and exists (select 1 from public.live_activity_tokens tokens where tokens.user_id = alarms.user_id)
      -- A run can be settled while the checkpoint still names it, after an edit on another phone.
      and not exists (
        select 1 from public.alarm_events events
        where events.user_id = alarms.user_id
          and events.alarm_id = alarms.id
          and events.scheduled_for = alarms.scheduled_for
      )
    order by alarms.user_id, (alarms.scheduled_for <= now()) desc, alarms.scheduled_for, alarms.id
  ),
  waiting as (
    select tokens.id, chosen.id as alarm_id, chosen.scheduled_for
    from chosen
    join public.live_activity_tokens tokens on tokens.user_id = chosen.user_id
    where not exists (
      select 1 from public.live_activity_deliveries sent
      where sent.token_id = tokens.id
        and sent.alarm_id = chosen.id
        and sent.scheduled_for = chosen.scheduled_for
    )
    order by chosen.scheduled_for, tokens.id
    limit greatest(1, least(batch_size_input, 500))
  ),
  claimed as (
    insert into public.live_activity_deliveries as sent (token_id, alarm_id, scheduled_for)
    select waiting.id, waiting.alarm_id, waiting.scheduled_for from waiting
    on conflict do nothing
    returning sent.token_id as claimed_token_id, sent.alarm_id as claimed_alarm_id
  )
  -- The notes and the code are never on the card, so they stay here.
  select tokens.id, tokens.start_token, tokens.environment, tokens.updated_at,
    to_jsonb(chosen) - 'notes' - 'expected_qr_payload'
  from claimed
  join public.live_activity_tokens tokens on tokens.id = claimed.claimed_token_id
  join chosen on chosen.user_id = tokens.user_id and chosen.id = claimed.claimed_alarm_id;
end;
$$;

revoke all on function public.claim_live_activity_starts(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_live_activity_starts(integer, integer) to service_role;

-- Set `enabled` to false for `server_card` to stop the server from starting cards.
insert into public.app_switches (key, enabled)
values ('server_card', true)
on conflict (key) do nothing;
