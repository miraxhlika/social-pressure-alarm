-- How a checkpoint calls for attention: a real alarm or a normal notification.
-- Null means nobody has chosen, and the app treats that as a reminder, so
-- existing rows need no backfill. Older app versions never send the column.
alter table public.user_alarms
add column if not exists attention text;

alter table public.user_alarms
drop constraint if exists user_alarms_attention_check;

alter table public.user_alarms
add constraint user_alarms_attention_check
check (attention is null or attention in ('alarm', 'reminder'));
