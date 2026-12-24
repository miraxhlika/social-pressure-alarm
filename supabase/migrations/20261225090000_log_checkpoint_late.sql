-- Someone did it after the window closed. The time is added to their own miss,
-- which stays a miss: outcome, streaks and alerts are untouched, and no push is sent.
-- A null done_late_at_input removes the time again.
create or replace function public.log_checkpoint_late(
  alarm_id_input text,
  scheduled_for_input timestamptz,
  done_late_at_input timestamptz,
  logged_at_input timestamptz
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  event_row public.alarm_events%rowtype;
begin
  if owner_id is null then
    raise exception 'Authentication required.';
  end if;

  -- Checked against when it was logged, so a phone that was offline can still
  -- send it later. The app also keeps the time after the end of the window,
  -- which only the phone knows once a checkpoint has been edited.
  if alarm_id_input is null
    or scheduled_for_input is null
    or logged_at_input is null
    or logged_at_input < scheduled_for_input
    or logged_at_input > scheduled_for_input + interval '24 hours 5 minutes'
    or logged_at_input > now() + interval '5 minutes'
    or done_late_at_input < scheduled_for_input
    or done_late_at_input > logged_at_input
  then
    return 'out_of_range';
  end if;

  select * into event_row
  from public.alarm_events events
  where events.user_id = owner_id
    and events.occurrence_key = alarm_id_input || '::' ||
      to_char(scheduled_for_input at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  for update;

  if not found then
    return 'not_found';
  end if;

  if event_row.outcome <> 'missed' then
    return 'not_missed';
  end if;

  -- The newest change wins, whichever phone it reaches the account from first.
  if (event_row.metadata ->> 'lateLoggedAt')::timestamptz >= logged_at_input then
    return 'stale';
  end if;

  update public.alarm_events events
  set metadata = (events.metadata - 'doneLateAt') || jsonb_strip_nulls(jsonb_build_object(
    'doneLateAt', to_char(done_late_at_input at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'lateLoggedAt', to_char(logged_at_input at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  ))
  where events.id = event_row.id;

  return 'saved';
end;
$$;

revoke all on function public.log_checkpoint_late(text, timestamptz, timestamptz, timestamptz) from public, anon;
grant execute on function public.log_checkpoint_late(text, timestamptz, timestamptz, timestamptz) to authenticated;
