-- Set `enabled` to false in the dashboard to make every alarm use Crisp Beacon
-- again. The choice stays saved on each phone and returns with the switch.
insert into public.app_switches (key, enabled)
values ('alarm_sounds', true)
on conflict (key) do nothing;
