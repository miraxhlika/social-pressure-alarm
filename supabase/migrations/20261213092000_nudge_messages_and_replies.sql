-- Nudges carry one of a few preset messages, and the person nudged can answer
-- with one tap. Only preset keys are stored, never free text.
-- The wording lives in lib/social/nudge-messages.ts and send-circle-alert.
alter table public.circle_nudges
add column if not exists reply_key text,
add column if not exists replied_at timestamptz;

alter table public.circle_nudges
drop constraint if exists circle_nudges_message_key_check;

-- 'check_in' is what older app versions send.
alter table public.circle_nudges
add constraint circle_nudges_message_key_check
check (message_key in ('check_in', 'thinking_of_you', 'next_one', 'need_a_hand'))
not valid;

alter table public.circle_nudges
drop constraint if exists circle_nudges_reply_key_check;

alter table public.circle_nudges
add constraint circle_nudges_reply_key_check
check (reply_key is null or reply_key in ('on_it'));

-- A sender can't write the recipient's reply.
drop policy if exists "circle_nudges_insert_sender" on public.circle_nudges;
create policy "circle_nudges_insert_sender"
on public.circle_nudges
for insert
with check (
  sender_user_id = auth.uid()
  and recipient_user_id <> auth.uid()
  and reply_key is null
  and replied_at is null
  and exists (
    select 1
    from public.circle_memberships memberships
    where memberships.circle_id = circle_nudges.circle_id
      and memberships.user_id = auth.uid()
  )
  and exists (
    select 1
    from public.alarm_events events
    where events.id = circle_nudges.alarm_event_id
      and events.circle_id = circle_nudges.circle_id
      and events.user_id = circle_nudges.recipient_user_id
      and events.outcome = 'missed'
      and events.share_misses
  )
);

-- Nudges the viewer sent or received, with the sender's name.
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
  order by nudges.created_at;
$$;

revoke all on function public.list_my_circle_nudges(text[]) from public, anon;
grant execute on function public.list_my_circle_nudges(text[]) to authenticated;
