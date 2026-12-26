-- Switches a feature off in every installed app, without an app update. To stop
-- real alarms, set `enabled` to false for `alarms` in the dashboard. Phones ask
-- every few hours and then use normal reminders instead.
create table if not exists public.app_switches (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{0,47}$'),
  enabled boolean not null default true
);

insert into public.app_switches (key, enabled)
values ('alarms', true)
on conflict (key) do nothing;

-- The app only reads, also signed out. Changes are made in the dashboard.
alter table public.app_switches enable row level security;
revoke all on table public.app_switches from public, anon, authenticated;
grant select on table public.app_switches to anon, authenticated;

drop policy if exists "app_switches_select_all" on public.app_switches;
create policy "app_switches_select_all"
on public.app_switches
for select
to anon, authenticated
using (true);
