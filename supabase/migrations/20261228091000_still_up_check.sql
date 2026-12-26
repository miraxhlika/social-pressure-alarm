-- Minutes from a check-in until the app asks "Are you still up?". 0 means someone
-- switched it off. Null means nobody has chosen, which is off too, so existing
-- rows need no backfill. Older app versions never send the column, so their
-- saves keep what another phone chose.
alter table public.user_alarms
add column if not exists still_up_minutes smallint;

alter table public.user_alarms
drop constraint if exists user_alarms_still_up_minutes_check;

alter table public.user_alarms
add constraint user_alarms_still_up_minutes_check
check (still_up_minutes is null or still_up_minutes in (0, 5, 10, 15));

-- Set `enabled` to false in the dashboard to stop the question everywhere.
-- Alarms of checkpoints keep working.
insert into public.app_switches (key, enabled)
values ('still_up', true)
on conflict (key) do nothing;
