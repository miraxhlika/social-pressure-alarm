-- Blocking and reporting. A block hides two people from each other everywhere:
-- check-ins, cheers, nudges, replies, names and alerts. Reports go to the owner of
-- the app, who reads them in the dashboard (open_reports).

-- Not exposed by the API. Asked directly, hidden_user_ids would tell someone who
-- has blocked them.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

create table if not exists public.user_blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  -- As they were when blocked, so a new name can't be used to send a message.
  blocked_name text,
  blocked_handle text,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint user_blocks_not_self_check check (blocker_id <> blocked_id)
);

-- The primary key covers "who did I block"; this covers "who blocked me" and the cascade.
create index if not exists user_blocks_blocked_id_idx
on public.user_blocks (blocked_id);

-- No policies on purpose: the app goes through the functions below.
alter table public.user_blocks enable row level security;
revoke all on table public.user_blocks from public, anon, authenticated;
grant select on table public.user_blocks to service_role;

create table if not exists public.content_reports (
  -- Made on the phone, so sending again after a lost answer is the same report.
  id uuid primary key,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reported_user_id uuid not null references auth.users (id) on delete cascade,
  circle_id uuid references public.circles (id) on delete set null,
  alarm_event_id text references public.alarm_events (id) on delete set null,
  reason text not null
    check (reason in ('harassment', 'offensive', 'spam', 'safety', 'other')),
  details text check (char_length(details) between 1 and 500),
  -- What the reporter saw, because names and check-ins can change afterwards.
  snapshot jsonb not null default '{}'::jsonb,
  status text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  created_at timestamptz not null default now(),
  handled_at timestamptz,
  constraint content_reports_not_self_check check (reporter_id <> reported_user_id)
);

create index if not exists content_reports_reporter_created_idx
on public.content_reports (reporter_id, created_at desc);
create index if not exists content_reports_reported_user_id_idx
on public.content_reports (reported_user_id);
create index if not exists content_reports_circle_id_idx
on public.content_reports (circle_id);
create index if not exists content_reports_alarm_event_id_idx
on public.content_reports (alarm_event_id);
create index if not exists content_reports_open_idx
on public.content_reports (created_at) where status = 'open';

-- No policies on purpose: only the dashboard and the functions get in.
alter table public.content_reports enable row level security;
revoke all on table public.content_reports from public, anon, authenticated;
grant select, update on table public.content_reports to service_role;

-- Everyone in a block with the caller, in either direction. It runs as its owner, so
-- it never triggers other policies. Used as (select ...), it runs once per query.
create or replace function private.hidden_user_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select array(
    select blocks.blocked_id
    from public.user_blocks blocks
    where blocks.blocker_id = (select auth.uid())
    union
    select blocks.blocker_id
    from public.user_blocks blocks
    where blocks.blocked_id = (select auth.uid())
  );
$$;

revoke all on function private.hidden_user_ids() from public, anon;
grant execute on function private.hidden_user_ids() to authenticated;

-- Whose check-in a cheer is for, also when the rules on alarm_events hide it.
create or replace function private.event_owner_id(event_id_input text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select events.user_id from public.alarm_events events where events.id = event_id_input;
$$;

revoke all on function private.event_owner_id(text) from public, anon;
grant execute on function private.event_owner_id(text) to authenticated;

create or replace function private.is_blocked_between(first_user_id uuid, second_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_blocks blocks
    where (blocks.blocker_id = first_user_id and blocks.blocked_id = second_user_id)
      or (blocks.blocker_id = second_user_id and blocks.blocked_id = first_user_id)
  );
$$;

revoke all on function private.is_blocked_between(uuid, uuid) from public, anon, authenticated;

create or replace function private.shares_circle(first_user_id uuid, second_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.circle_memberships mine
    join public.circle_memberships theirs
      on theirs.circle_id = mine.circle_id
    where mine.user_id = first_user_id
      and theirs.user_id = second_user_id
  );
$$;

revoke all on function private.shares_circle(uuid, uuid) from public, anon, authenticated;

-- For send-circle-alert and process-due-alarms, which skip row level security.
create or replace function public.list_ids_blocked_with(user_id_input uuid)
returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select blocks.blocked_id from public.user_blocks blocks where blocks.blocker_id = user_id_input
  union
  select blocks.blocker_id from public.user_blocks blocks where blocks.blocked_id = user_id_input;
$$;

revoke all on function public.list_ids_blocked_with(uuid) from public, anon, authenticated;
grant execute on function public.list_ids_blocked_with(uuid) to service_role;

-- Restrictive: these narrow every other policy on the table instead of replacing it.
-- The caller is never in their own list, so their own rows are unaffected.

-- No (select ...) in this one. The rule for adding yourself to a new circle reads circles,
-- which reads this table, and Postgres refuses such a loop once a policy here has a subquery.
drop policy if exists "circle_memberships_hide_blocked" on public.circle_memberships;
create policy "circle_memberships_hide_blocked"
on public.circle_memberships
as restrictive
for select
to authenticated
using (user_id = auth.uid() or user_id <> all (private.hidden_user_ids()));

drop policy if exists "alarm_events_hide_blocked" on public.alarm_events;
create policy "alarm_events_hide_blocked"
on public.alarm_events
as restrictive
for select
to authenticated
using (user_id <> all ((select private.hidden_user_ids())::uuid[]));

drop policy if exists "proof_shares_hide_blocked" on public.proof_shares;
create policy "proof_shares_hide_blocked"
on public.proof_shares
as restrictive
for select
to authenticated
using (user_id <> all ((select private.hidden_user_ids())::uuid[]));

-- For all: also stops a nudge written straight to the table.
drop policy if exists "circle_nudges_hide_blocked" on public.circle_nudges;
create policy "circle_nudges_hide_blocked"
on public.circle_nudges
as restrictive
for all
to authenticated
using (
  sender_user_id <> all ((select private.hidden_user_ids())::uuid[])
  and recipient_user_id <> all ((select private.hidden_user_ids())::uuid[])
)
with check (
  sender_user_id <> all ((select private.hidden_user_ids())::uuid[])
  and recipient_user_id <> all ((select private.hidden_user_ids())::uuid[])
);

-- An event id names its owner and time, so other people's cheers on a hidden
-- check-in are hidden too.
drop policy if exists "alarm_event_reactions_hide_blocked" on public.alarm_event_reactions;
create policy "alarm_event_reactions_hide_blocked"
on public.alarm_event_reactions
as restrictive
for all
to authenticated
using (
  actor_id <> all ((select private.hidden_user_ids())::uuid[])
  and private.event_owner_id(event_id) <> all ((select private.hidden_user_ids())::uuid[])
)
with check (
  actor_id <> all ((select private.hidden_user_ids())::uuid[])
  and private.event_owner_id(event_id) <> all ((select private.hidden_user_ids())::uuid[])
);

-- The next five functions are unchanged apart from the block checks. Same names,
-- arguments and columns, so app versions already out keep working.

create or replace function public.list_visible_alarm_events(
  limit_count integer default 20,
  offset_count integer default 0
)
returns table (
  event_id text,
  alarm_id text,
  alarm_label text,
  outcome text,
  resolved_at timestamptz,
  scheduled_for timestamptz,
  circle_id uuid,
  circle_name text,
  actor_id uuid,
  actor_display_name text,
  actor_handle text,
  is_own_event boolean,
  metadata jsonb
)
language sql
security definer
set search_path = public
as $$
  select
    alarm_events.id as event_id,
    alarm_events.alarm_id,
    alarm_events.alarm_label,
    alarm_events.outcome,
    alarm_events.resolved_at,
    alarm_events.scheduled_for,
    alarm_events.circle_id,
    circles.name as circle_name,
    alarm_events.user_id as actor_id,
    coalesce(nullif(profiles.display_name, ''), nullif(profiles.handle, ''), 'Circle member') as actor_display_name,
    coalesce(nullif(profiles.handle, ''), 'member') as actor_handle,
    alarm_events.user_id = auth.uid() as is_own_event,
    alarm_events.metadata
  from public.alarm_events
  left join public.circles
    on circles.id = alarm_events.circle_id
  left join public.profiles
    on profiles.id = alarm_events.user_id
  where alarm_events.circle_id is not null
    and exists (
      select 1
      from public.circle_memberships memberships
      where memberships.circle_id = alarm_events.circle_id
        and memberships.user_id = auth.uid()
    )
    and (
      (alarm_events.outcome = 'confirmed' and alarm_events.share_successes)
      or (alarm_events.outcome = 'missed' and alarm_events.share_misses)
    )
    and alarm_events.user_id <> all ((select private.hidden_user_ids())::uuid[])
  order by alarm_events.resolved_at desc
  limit greatest(1, least(coalesce(limit_count, 20), 250))
  offset greatest(0, coalesce(offset_count, 0));
$$;

revoke all on function public.list_visible_alarm_events(integer, integer) from public;
grant execute on function public.list_visible_alarm_events(integer, integer) to authenticated;

create or replace function public.list_circle_members(circle_id_input uuid)
returns table (
  member_id uuid,
  display_name text,
  handle text,
  role text,
  joined_at timestamptz,
  is_me boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    memberships.user_id as member_id,
    coalesce(nullif(profiles.display_name, ''), nullif(profiles.handle, ''), 'Circle member') as display_name,
    coalesce(nullif(profiles.handle, ''), '') as handle,
    memberships.role,
    memberships.joined_at,
    memberships.user_id = auth.uid() as is_me
  from public.circle_memberships memberships
  left join public.profiles
    on profiles.id = memberships.user_id
  where memberships.circle_id = circle_id_input
    and public.is_circle_member(circle_id_input)
    and memberships.user_id <> all ((select private.hidden_user_ids())::uuid[])
  order by (memberships.role = 'owner') desc, memberships.joined_at, memberships.id;
$$;

revoke all on function public.list_circle_members(uuid) from public, anon;
grant execute on function public.list_circle_members(uuid) to authenticated;

create or replace function public.list_my_circle_nudges(alarm_event_ids_input text[])
returns table (
  alarm_event_id text,
  message_key text,
  reply_key text,
  is_sender boolean,
  sender_name text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    nudges.alarm_event_id,
    nudges.message_key,
    nudges.reply_key,
    nudges.sender_user_id = auth.uid() as is_sender,
    coalesce(nullif(profiles.display_name, ''), nullif(profiles.handle, ''), 'Circle member') as sender_name
  from public.circle_nudges nudges
  left join public.profiles
    on profiles.id = nudges.sender_user_id
  where nudges.alarm_event_id = any (alarm_event_ids_input)
    and (nudges.sender_user_id = auth.uid() or nudges.recipient_user_id = auth.uid())
    and nudges.sender_user_id <> all ((select private.hidden_user_ids())::uuid[])
    and nudges.recipient_user_id <> all ((select private.hidden_user_ids())::uuid[])
  order by nudges.created_at;
$$;

revoke all on function public.list_my_circle_nudges(text[]) from public, anon;
grant execute on function public.list_my_circle_nudges(text[]) to authenticated;

-- Someone the owner blocked gets the same answer as for a code that doesn't exist.
create or replace function public.get_circle_invite(invite_code_input text, inviter_handle_input text default null)
returns table (
  circle_name text,
  inviter_name text,
  member_count integer
)
language sql
stable
security definer
set search_path = public
as $$
  select
    circles.name as circle_name,
    (
      select nullif(profiles.display_name, '')
      from public.profiles
      join public.circle_memberships memberships
        on memberships.user_id = profiles.id
      where memberships.circle_id = circles.id
        and lower(profiles.handle) = lower(trim(coalesce(inviter_handle_input, '')))
        and memberships.user_id <> all ((select private.hidden_user_ids())::uuid[])
      limit 1
    ) as inviter_name,
    (
      select count(*)::integer
      from public.circle_memberships memberships
      where memberships.circle_id = circles.id
        and memberships.user_id <> all ((select private.hidden_user_ids())::uuid[])
    ) as member_count
  from public.circles
  where circles.invite_code = lower(trim(coalesce(invite_code_input, '')))
    and trim(coalesce(invite_code_input, '')) <> ''
    and not exists (
      select 1
      from public.user_blocks blocks
      where blocks.blocker_id = circles.owner_id
        and blocks.blocked_id = auth.uid()
    );
$$;

revoke all on function public.get_circle_invite(text, text) from public;
grant execute on function public.get_circle_invite(text, text) to anon, authenticated;

create or replace function public.join_circle_with_invite_code(invite_code_input text)
returns table (
  id uuid,
  name text,
  description text,
  invite_code text,
  created_at timestamptz,
  updated_at timestamptz,
  role text,
  notifications_enabled boolean,
  member_count integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  normalized_invite_code text;
  target_circle public.circles%rowtype;
  membership_row public.circle_memberships%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sign in to manage accountability circles.';
  end if;

  normalized_invite_code := lower(trim(coalesce(invite_code_input, '')));

  if normalized_invite_code = '' then
    raise exception 'Invite code is required.';
  end if;

  select *
  into target_circle
  from public.circles
  where circles.invite_code = normalized_invite_code;

  if not found then
    raise exception 'No circle matches that invite code.';
  end if;

  -- Checked first, so someone the owner blocked learns nothing by blocking back.
  if exists (
    select 1
    from public.user_blocks blocks
    where blocks.blocker_id = target_circle.owner_id
      and blocks.blocked_id = auth.uid()
  ) then
    raise exception 'No circle matches that invite code.';
  end if;

  if exists (
    select 1
    from public.user_blocks blocks
    where blocks.blocker_id = auth.uid()
      and blocks.blocked_id = target_circle.owner_id
  ) then
    raise exception 'You blocked the person who runs this circle. Unblock them in Settings to join.';
  end if;

  insert into public.circle_memberships (circle_id, user_id, role, notifications_enabled)
  values (
    target_circle.id,
    auth.uid(),
    case
      when target_circle.owner_id = auth.uid() then 'owner'
      else 'member'
    end,
    true
  )
  on conflict (circle_id, user_id) do nothing;

  select *
  into membership_row
  from public.circle_memberships
  where circle_id = target_circle.id
    and user_id = auth.uid();

  if not found then
    raise exception 'Unable to join circle right now.';
  end if;

  return query
  select
    target_circle.id,
    target_circle.name,
    target_circle.description,
    target_circle.invite_code,
    target_circle.created_at,
    target_circle.updated_at,
    membership_row.role,
    membership_row.notifications_enabled,
    (
      select count(*)::integer
      from public.circle_memberships memberships
      where memberships.circle_id = target_circle.id
        and memberships.user_id <> all ((select private.hidden_user_ids())::uuid[])
    ) as member_count;
end;
$$;

revoke all on function public.join_circle_with_invite_code(text) from public;
grant execute on function public.join_circle_with_invite_code(text) to authenticated;

-- Nobody stays in a circle run by someone they have a block with: the owner couldn't
-- see them, and the circle's name would still reach them.
create or replace function public.block_user(user_id_input uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_id uuid := auth.uid();
  shared_circle record;
begin
  if caller_id is null then
    raise exception 'Sign in to block someone.';
  end if;

  if user_id_input is null or user_id_input = caller_id then
    raise exception 'Choose someone else to block.';
  end if;

  if not exists (select 1 from auth.users where users.id = user_id_input) then
    raise exception 'That account no longer exists.';
  end if;

  -- Works without a shared circle, in case they left a moment ago, but then no name
  -- is given away. The same if they already blocked the caller.
  insert into public.user_blocks (blocker_id, blocked_id, blocked_name, blocked_handle)
  select caller_id, user_id_input, nullif(profiles.display_name, ''), nullif(profiles.handle, '')
  from (select 1) as one_row
  left join public.profiles
    on profiles.id = user_id_input
    and private.shares_circle(caller_id, user_id_input)
    and not private.is_blocked_between(caller_id, user_id_input)
  where true
  on conflict (blocker_id, blocked_id) do nothing;

  for shared_circle in
    select circles.id, circles.owner_id
    from public.circles
    where (
      circles.owner_id = caller_id
      and exists (
        select 1 from public.circle_memberships memberships
        where memberships.circle_id = circles.id and memberships.user_id = user_id_input
      )
    ) or (
      circles.owner_id = user_id_input
      and exists (
        select 1 from public.circle_memberships memberships
        where memberships.circle_id = circles.id and memberships.user_id = caller_id
      )
    )
    order by circles.id
  loop
    if shared_circle.owner_id = caller_id then
      perform public.end_circle_membership(shared_circle.id, user_id_input);

      -- As when removing someone: they know the old code.
      update public.circles
      set invite_code = substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
      where circles.id = shared_circle.id;
    else
      perform public.end_circle_membership(shared_circle.id, caller_id);
    end if;
  end loop;
end;
$$;

revoke all on function public.block_user(uuid) from public, anon;
grant execute on function public.block_user(uuid) to authenticated;

create or replace function public.unblock_user(user_id_input uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to unblock someone.';
  end if;

  delete from public.user_blocks
  where blocker_id = auth.uid()
    and blocked_id = user_id_input;
end;
$$;

revoke all on function public.unblock_user(uuid) from public, anon;
grant execute on function public.unblock_user(uuid) to authenticated;

-- shared_circle_ids lets a circle show that someone you blocked is in it. It is empty
-- if they blocked you too, or blocking back would reveal where they are.
create or replace function public.list_blocked_people()
returns table (
  user_id uuid,
  display_name text,
  handle text,
  blocked_at timestamptz,
  shared_circle_ids uuid[]
)
language sql
stable
security definer
set search_path = public
as $$
  select
    blocks.blocked_id as user_id,
    coalesce(blocks.blocked_name, blocks.blocked_handle, 'Someone you blocked') as display_name,
    coalesce(blocks.blocked_handle, '') as handle,
    blocks.created_at as blocked_at,
    array(
      select mine.circle_id
      from public.circle_memberships mine
      join public.circle_memberships theirs
        on theirs.circle_id = mine.circle_id
      where mine.user_id = auth.uid()
        and theirs.user_id = blocks.blocked_id
        and not exists (
          select 1
          from public.user_blocks reverse_blocks
          where reverse_blocks.blocker_id = blocks.blocked_id
            and reverse_blocks.blocked_id = auth.uid()
        )
    ) as shared_circle_ids
  from public.user_blocks blocks
  where blocks.blocker_id = auth.uid()
  order by blocks.created_at desc;
$$;

revoke all on function public.list_blocked_people() from public, anon;
grant execute on function public.list_blocked_people() to authenticated;

-- A new owner can be someone a member has a block with. Covers leaving, deleting an
-- account and changes made in the dashboard.
create or replace function private.end_memberships_blocked_with_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  affected_member_id uuid;
begin
  for affected_member_id in
    select memberships.user_id
    from public.circle_memberships memberships
    where memberships.circle_id = new.id
      and memberships.user_id <> new.owner_id
      and private.is_blocked_between(memberships.user_id, new.owner_id)
  loop
    perform public.end_circle_membership(new.id, affected_member_id);
  end loop;

  return null;
end;
$$;

revoke all on function private.end_memberships_blocked_with_owner() from public, anon, authenticated;

drop trigger if exists end_memberships_blocked_with_owner on public.circles;
create trigger end_memberships_blocked_with_owner
after update of owner_id on public.circles
for each row
when (old.owner_id is distinct from new.owner_id)
execute function private.end_memberships_blocked_with_owner();

-- Accepts a report also when the circle is no longer shared, because someone can leave
-- right after. Returns nothing about the other person. Only check-ins the reporter
-- could see are copied.
create or replace function public.report_user(
  report_id_input uuid,
  reported_user_id_input uuid,
  reason_input text,
  details_input text default null,
  circle_id_input uuid default null,
  alarm_event_id_input text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_id uuid := auth.uid();
  profile_row public.profiles%rowtype;
  circle_row public.circles%rowtype;
  event_row public.alarm_events%rowtype;
begin
  if caller_id is null then
    raise exception 'Sign in to send a report.';
  end if;

  if report_id_input is null or reported_user_id_input is null or reported_user_id_input = caller_id then
    raise exception 'Choose someone else to report.';
  end if;

  if not exists (select 1 from auth.users where users.id = reported_user_id_input) then
    raise exception 'That account no longer exists.';
  end if;

  if exists (select 1 from public.content_reports where content_reports.id = report_id_input) then
    return;
  end if;

  if (
    select count(*)
    from public.content_reports
    where reporter_id = caller_id
      and created_at > now() - interval '1 day'
  ) >= 20 then
    raise exception 'You have sent a lot of reports today. Try again tomorrow.';
  end if;

  select * into profile_row from public.profiles where profiles.id = reported_user_id_input;

  select * into circle_row
  from public.circles
  where circles.id = circle_id_input
    and public.is_circle_member(circles.id);

  select * into event_row
  from public.alarm_events
  where alarm_events.id = alarm_event_id_input
    and alarm_events.user_id = reported_user_id_input
    and alarm_events.circle_id is not null
    and public.is_circle_member(alarm_events.circle_id)
    and (
      (alarm_events.outcome = 'confirmed' and alarm_events.share_successes)
      or (alarm_events.outcome = 'missed' and alarm_events.share_misses)
    );

  insert into public.content_reports (
    id, reporter_id, reported_user_id, circle_id, alarm_event_id, reason, details, snapshot
  ) values (
    report_id_input,
    caller_id,
    reported_user_id_input,
    circle_row.id,
    event_row.id,
    reason_input,
    nullif(btrim(left(details_input, 500)), ''),
    jsonb_strip_nulls(jsonb_build_object(
      'displayName', profile_row.display_name,
      'handle', profile_row.handle,
      'circleName', circle_row.name,
      'circleDescription', circle_row.description,
      'runsCircle', circle_row.owner_id = reported_user_id_input,
      'checkpointLabel', event_row.alarm_label,
      'outcome', event_row.outcome,
      'resolvedAt', event_row.resolved_at,
      'sharedCircle', private.shares_circle(caller_id, reported_user_id_input)
    ))
  )
  on conflict (id) do nothing;
end;
$$;

revoke all on function public.report_user(uuid, uuid, text, text, uuid, text) from public, anon;
grant execute on function public.report_user(uuid, uuid, text, text, uuid, text) to authenticated;

-- Open it in the dashboard. To close a report, set status and handled_at in content_reports.
create or replace view public.open_reports
with (security_invoker = true)
as
select
  reports.id,
  reports.created_at,
  round(extract(epoch from now() - reports.created_at) / 3600) as hours_open,
  reports.reason,
  reports.details,
  reports.snapshot,
  reports.reported_user_id,
  reported.handle as reported_handle_now,
  (
    select count(distinct others.reporter_id)
    from public.content_reports others
    where others.reported_user_id = reports.reported_user_id
  ) as people_reporting,
  reports.reporter_id,
  reporter.handle as reporter_handle
from public.content_reports reports
left join public.profiles reported on reported.id = reports.reported_user_id
left join public.profiles reporter on reporter.id = reports.reporter_id
where reports.status = 'open'
order by reports.created_at;

revoke all on table public.open_reports from public, anon, authenticated;
