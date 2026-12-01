-- Custom repeat days: a checkpoint can repeat on any chosen set of weekdays
-- (repeat_schedule = 'custom'), stored as Postgres day-of-week numbers
-- (0 = Sunday … 6 = Saturday, matching JavaScript's Date#getDay). Existing
-- 'daily' / 'weekdays' rows keep repeat_days null and need no backfill.

alter table public.user_alarms
add column if not exists repeat_days smallint[];

alter table public.user_alarms
drop constraint if exists user_alarms_repeat_schedule_check;

alter table public.user_alarms
add constraint user_alarms_repeat_schedule_check
check (repeat_schedule in ('once', 'daily', 'weekdays', 'custom'));

alter table public.user_alarms
drop constraint if exists user_alarms_repeat_days_check;

alter table public.user_alarms
add constraint user_alarms_repeat_days_check
check (
  repeat_days is null
  or (
    cardinality(repeat_days) between 1 and 7
    and repeat_days <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]
  )
);

alter table public.user_alarms
drop constraint if exists user_alarms_custom_repeat_days_check;

alter table public.user_alarms
add constraint user_alarms_custom_repeat_days_check
check (repeat_schedule <> 'custom' or repeat_days is not null);

-- Day-aware variant. Presets delegate to the existing five-argument function so
-- their behaviour is unchanged.
create or replace function public.next_alarm_occurrence(
  hour_input integer,
  minute_input integer,
  repeat_schedule_input text,
  timezone_input text,
  after_input timestamptz,
  repeat_days_input smallint[]
)
returns timestamptz
language plpgsql
stable
set search_path = public
as $$
declare
  local_after timestamp;
  local_candidate timestamp;
  skipped integer := 0;
begin
  if repeat_schedule_input <> 'custom' then
    return public.next_alarm_occurrence(
      hour_input, minute_input, repeat_schedule_input, timezone_input, after_input
    );
  end if;

  if repeat_days_input is null or cardinality(repeat_days_input) = 0 then
    return null;
  end if;

  begin
    local_after := after_input at time zone timezone_input;
  exception when invalid_parameter_value then
    timezone_input := 'UTC';
    local_after := after_input at time zone timezone_input;
  end;

  local_candidate := date_trunc('day', local_after)
    + make_interval(hours => hour_input, mins => minute_input);

  if local_candidate <= local_after then
    local_candidate := local_candidate + interval '1 day';
  end if;

  -- At most six skips reach any chosen day; the bound guards against bad data.
  while not (extract(dow from local_candidate)::smallint = any (repeat_days_input)) loop
    if skipped >= 7 then
      return null;
    end if;

    local_candidate := local_candidate + interval '1 day';
    skipped := skipped + 1;
  end loop;

  return local_candidate at time zone timezone_input;
end;
$$;

-- The two occurrence resolvers below are unchanged apart from passing
-- alarm_row.repeat_days to next_alarm_occurrence.

create or replace function public.resolve_alarm_occurrence(
  alarm_id_input text,
  scheduled_for_input timestamptz,
  outcome_input text,
  captured_at_input timestamptz,
  schedule_revision_input integer,
  metadata_input jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  owner_id uuid := auth.uid();
  alarm_row public.user_alarms%rowtype;
  event_row public.alarm_events%rowtype;
  occurrence_key_value text;
  deadline_at timestamptz;
  next_scheduled_for timestamptz;
  event_id_value text;
  social_settings_value jsonb;
  correction_revision integer;
begin
  if owner_id is null then
    raise exception 'Authentication required.';
  end if;

  if outcome_input not in ('confirmed', 'missed') then
    raise exception 'Unsupported alarm outcome.';
  end if;

  select * into alarm_row
  from public.user_alarms
  where user_id = owner_id and id = alarm_id_input
  for update;

  if not found then
    return jsonb_build_object('status', 'rejected', 'reason', 'alarm_not_found');
  end if;

  occurrence_key_value := alarm_id_input || '::' ||
    to_char(scheduled_for_input at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  deadline_at := scheduled_for_input + make_interval(secs => alarm_row.grace_period_seconds);

  if outcome_input = 'confirmed' and captured_at_input > deadline_at then
    return jsonb_build_object('status', 'rejected', 'reason', 'proof_after_deadline');
  end if;

  select * into event_row
  from public.alarm_events
  where user_id = owner_id and occurrence_key = occurrence_key_value
  for update;

  social_settings_value := coalesce(metadata_input->'socialSettings', alarm_row.social_settings, '{}'::jsonb);

  if found then
    if event_row.outcome = outcome_input then
      return jsonb_build_object(
        'status', 'duplicate',
        'eventId', event_row.id,
        'scheduledFor', alarm_row.scheduled_for
      );
    end if;

    if event_row.outcome = 'missed' and outcome_input = 'confirmed' then
      insert into public.alarm_outcome_revisions (
        alarm_event_id, previous_outcome, next_outcome, reason, metadata
      ) values (
        event_row.id, 'missed', 'confirmed', 'valid_offline_proof', metadata_input
      );

      update public.alarm_events
      set outcome = 'confirmed',
          resolved_at = captured_at_input,
          captured_at = captured_at_input,
          source = 'device',
          share_successes = event_row.share_misses or coalesce((social_settings_value->>'shareSuccesses')::boolean, false),
          metadata = metadata_input
      where id = event_row.id
      returning * into event_row;

      update public.proof_shares
      set payload = payload || jsonb_build_object(
        'outcome', 'confirmed',
        'correctedAt', timezone('utc', now())
      )
      where alarm_event_id = event_row.id;

      select count(*)::integer into correction_revision
      from public.alarm_outcome_revisions
      where alarm_event_id = event_row.id;

      insert into public.alarm_notification_outbox (alarm_event_id, kind, revision)
      values (event_row.id, 'outcome_correction', correction_revision)
      on conflict do nothing;

      return jsonb_build_object(
        'status', 'corrected',
        'eventId', event_row.id,
        'scheduledFor', alarm_row.scheduled_for
      );
    end if;

    return jsonb_build_object('status', 'rejected', 'reason', 'outcome_already_confirmed');
  end if;

  event_id_value := owner_id::text || '::' || occurrence_key_value;
  insert into public.alarm_events (
    id, user_id, alarm_id, alarm_label, occurrence_key, scheduled_for,
    outcome, resolved_at, captured_at, schedule_revision, source, circle_id,
    share_successes, share_misses, metadata
  ) values (
    event_id_value, owner_id, alarm_row.id, alarm_row.label, occurrence_key_value, scheduled_for_input,
    outcome_input, captured_at_input, captured_at_input, schedule_revision_input, 'device',
    nullif(social_settings_value->>'circleId', '')::uuid,
    coalesce((social_settings_value->>'shareSuccesses')::boolean, false),
    coalesce((social_settings_value->>'shareMisses')::boolean, false), metadata_input
  ) returning * into event_row;

  if event_row.circle_id is not null and (
    (outcome_input = 'confirmed' and event_row.share_successes) or
    (outcome_input = 'missed' and event_row.share_misses)
  ) then
    insert into public.proof_shares (alarm_event_id, user_id, circle_id, payload)
    values (event_row.id, owner_id, event_row.circle_id, metadata_input)
    on conflict (alarm_event_id, circle_id) do update set payload = excluded.payload;
  end if;

  if outcome_input = 'missed' and event_row.share_misses then
    insert into public.alarm_notification_outbox (alarm_event_id, kind)
    values (event_row.id, 'missed_checkpoint')
    on conflict do nothing;
  end if;

  if alarm_row.scheduled_for = scheduled_for_input and alarm_row.schedule_revision = schedule_revision_input then
    if alarm_row.repeat_schedule = 'once' then
      update public.user_alarms
      set is_active = false, last_outcome = outcome_input
      where user_id = owner_id and id = alarm_row.id;
      next_scheduled_for := scheduled_for_input;
    else
      next_scheduled_for := public.next_alarm_occurrence(
        alarm_row.hour,
        alarm_row.minute,
        alarm_row.repeat_schedule,
        alarm_row.timezone,
        scheduled_for_input,
        alarm_row.repeat_days
      );
      update public.user_alarms
      set scheduled_for = next_scheduled_for, last_outcome = outcome_input
      where user_id = owner_id and id = alarm_row.id;
    end if;
  else
    next_scheduled_for := alarm_row.scheduled_for;
  end if;

  return jsonb_build_object(
    'status', 'created',
    'eventId', event_row.id,
    'scheduledFor', next_scheduled_for
  );
end;
$$;

revoke all on function public.resolve_alarm_occurrence(text, timestamptz, text, timestamptz, integer, jsonb) from public;
grant execute on function public.resolve_alarm_occurrence(text, timestamptz, text, timestamptz, integer, jsonb) to authenticated;

create or replace function public.claim_due_alarm_occurrences(batch_size_input integer default 100)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  alarm_row public.user_alarms%rowtype;
  occurrence_key_value text;
  event_id_value text;
  social_settings_value jsonb;
  claimed_count integer := 0;
  next_scheduled_for timestamptz;
begin
  for alarm_row in
    select * from public.user_alarms
    where is_active
      and scheduled_for is not null
      and scheduled_for + make_interval(secs => grace_period_seconds) < timezone('utc', now())
    order by scheduled_for
    for update skip locked
    limit greatest(1, least(batch_size_input, 500))
  loop
    occurrence_key_value := alarm_row.id || '::' ||
      to_char(alarm_row.scheduled_for at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    event_id_value := alarm_row.user_id::text || '::' || occurrence_key_value;
    social_settings_value := coalesce(alarm_row.social_settings, '{}'::jsonb);

    insert into public.alarm_events (
      id, user_id, alarm_id, alarm_label, occurrence_key, scheduled_for,
      outcome, resolved_at, captured_at, schedule_revision, source, circle_id,
      share_successes, share_misses, metadata
    ) values (
      event_id_value, alarm_row.user_id, alarm_row.id, alarm_row.label,
      occurrence_key_value, alarm_row.scheduled_for, 'missed',
      alarm_row.scheduled_for + make_interval(secs => alarm_row.grace_period_seconds),
      alarm_row.scheduled_for + make_interval(secs => alarm_row.grace_period_seconds),
      alarm_row.schedule_revision, 'server',
      nullif(social_settings_value->>'circleId', '')::uuid,
      coalesce((social_settings_value->>'shareSuccesses')::boolean, false),
      coalesce((social_settings_value->>'shareMisses')::boolean, false),
      jsonb_build_object('gracePeriodSeconds', alarm_row.grace_period_seconds)
    ) on conflict (user_id, occurrence_key) do nothing;

    if found and coalesce((social_settings_value->>'shareMisses')::boolean, false) then
      insert into public.proof_shares (alarm_event_id, user_id, circle_id, payload)
      select event_id_value, alarm_row.user_id, nullif(social_settings_value->>'circleId', '')::uuid,
        jsonb_build_object('gracePeriodSeconds', alarm_row.grace_period_seconds)
      where nullif(social_settings_value->>'circleId', '') is not null
      on conflict (alarm_event_id, circle_id) do nothing;

      insert into public.alarm_notification_outbox (alarm_event_id, kind)
      values (event_id_value, 'missed_checkpoint')
      on conflict do nothing;
    end if;

    if alarm_row.repeat_schedule = 'once' then
      update public.user_alarms
      set is_active = false, last_outcome = 'missed'
      where user_id = alarm_row.user_id and id = alarm_row.id;
    else
      next_scheduled_for := public.next_alarm_occurrence(
        alarm_row.hour, alarm_row.minute, alarm_row.repeat_schedule,
        alarm_row.timezone, alarm_row.scheduled_for, alarm_row.repeat_days
      );
      update public.user_alarms
      set scheduled_for = next_scheduled_for, last_outcome = 'missed'
      where user_id = alarm_row.user_id and id = alarm_row.id;
    end if;

    claimed_count := claimed_count + 1;
  end loop;

  return claimed_count;
end;
$$;

revoke all on function public.claim_due_alarm_occurrences(integer) from public, anon, authenticated;
grant execute on function public.claim_due_alarm_occurrences(integer) to service_role;
