-- Optional per-checkpoint notification tone. Null means "use the device's
-- global Soundscape preference", so existing rows need no backfill.
alter table public.user_alarms
add column if not exists sound_id text;

alter table public.user_alarms
drop constraint if exists user_alarms_sound_id_check;

alter table public.user_alarms
add constraint user_alarms_sound_id_check
check (sound_id is null or sound_id in ('default', 'terracotta-chime', 'sunrise-pulse', 'crisp-beacon'));
