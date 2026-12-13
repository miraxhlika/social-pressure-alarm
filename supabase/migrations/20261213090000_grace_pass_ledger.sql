-- Grace Passes follow the account: every pass earned and every pass used is one
-- row that never changes. A phone works out its bank from the newest of each, so
-- two phones that sync in any order agree, and a used pass can't come back.
create table if not exists public.grace_pass_events (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('earned', 'used')),
  occurred_at timestamptz not null,
  -- The forgiven miss, for 'used' rows.
  alarm_id text,
  missed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, kind, occurred_at),
  constraint grace_pass_events_used_miss_check
    check (kind = 'earned' or (alarm_id is not null and missed_at is not null))
);

alter table public.grace_pass_events enable row level security;

-- Rows are immutable; delete is for "Delete checkpoint data".
revoke all on table public.grace_pass_events from anon, authenticated;
grant select, insert, delete on table public.grace_pass_events to authenticated;

drop policy if exists "grace_pass_events_select_self" on public.grace_pass_events;
create policy "grace_pass_events_select_self"
on public.grace_pass_events
for select
to authenticated
using (user_id = (select auth.uid()));

drop policy if exists "grace_pass_events_insert_self" on public.grace_pass_events;
create policy "grace_pass_events_insert_self"
on public.grace_pass_events
for insert
to authenticated
with check (user_id = (select auth.uid()));

drop policy if exists "grace_pass_events_delete_self" on public.grace_pass_events;
create policy "grace_pass_events_delete_self"
on public.grace_pass_events
for delete
to authenticated
using (user_id = (select auth.uid()));
