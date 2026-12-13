-- Circle control: leave a circle, remove someone, see every member, mute one
-- circle, and show who sent an invite before joining.

-- Policies on circle_memberships can't look the table up directly without
-- triggering themselves, so membership checks go through this function.
-- It already exists in production without a migration, hence the parameter name.
create or replace function public.is_circle_member(target_circle_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.circle_memberships memberships
    where memberships.circle_id = target_circle_id
      and memberships.user_id = auth.uid()
  );
$$;

revoke all on function public.is_circle_member(uuid) from public, anon;
grant execute on function public.is_circle_member(uuid) to authenticated;

drop policy if exists "circle_memberships_select_members" on public.circle_memberships;
create policy "circle_memberships_select_members"
on public.circle_memberships
for select
to authenticated
using (user_id = auth.uid() or public.is_circle_member(circle_id));

-- Joining goes through join_circle_with_invite_code. Writing the row directly is
-- only for an owner adding themself to the circle they just created; otherwise
-- someone who was removed could add themself back.
drop policy if exists "circle_memberships_insert_self_or_owner" on public.circle_memberships;
drop policy if exists "circle_memberships_insert_owner_self" on public.circle_memberships;
create policy "circle_memberships_insert_owner_self"
on public.circle_memberships
for insert
to authenticated
with check (
  user_id = auth.uid()
  and role = 'owner'
  and exists (
    select 1
    from public.circles owned_circles
    where owned_circles.id = circle_memberships.circle_id
      and owned_circles.owner_id = auth.uid()
  )
);

-- A member may mute their own circle and change nothing else, roles included.
drop policy if exists "circle_memberships_update_self_or_owner" on public.circle_memberships;
drop policy if exists "circle_memberships_update_self" on public.circle_memberships;
create policy "circle_memberships_update_self"
on public.circle_memberships
for update
to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

revoke update on table public.circle_memberships from anon, authenticated;
grant update (notifications_enabled) on table public.circle_memberships to authenticated;

-- Sharing needs membership. A phone that hasn't heard about leaving or being
-- removed keeps sending the old circle, so it is dropped here: the checkpoint or
-- check-in is still saved, just privately.
create or replace function public.drop_circle_from_alarm_without_membership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.circle_memberships memberships
    where memberships.circle_id::text = new.social_settings->>'circleId'
      and memberships.user_id = new.user_id
  ) then
    new.social_settings := '{}'::jsonb;
  end if;

  return new;
end;
$$;

drop trigger if exists drop_circle_without_membership on public.user_alarms;
create trigger drop_circle_without_membership
before insert or update on public.user_alarms
for each row
when (coalesce(new.social_settings->>'circleId', '') <> '')
execute function public.drop_circle_from_alarm_without_membership();

create or replace function public.drop_circle_from_event_without_membership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.circle_memberships memberships
    where memberships.circle_id = new.circle_id
      and memberships.user_id = new.user_id
  ) then
    new.circle_id := null;
    new.share_successes := false;
    new.share_misses := false;
  end if;

  return new;
end;
$$;

drop trigger if exists drop_circle_without_membership on public.alarm_events;
create trigger drop_circle_without_membership
before insert or update on public.alarm_events
for each row
when (new.circle_id is not null)
execute function public.drop_circle_from_event_without_membership();

revoke all on function public.drop_circle_from_alarm_without_membership() from public, anon, authenticated;
revoke all on function public.drop_circle_from_event_without_membership() from public, anon, authenticated;

-- Runs after a membership ends: their checkpoints go private and the circle no
-- longer sees their past check-ins. Their own history is kept.
create or replace function public.stop_sharing_with_circle(circle_id_input uuid, user_id_input uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.user_alarms
  set social_settings = '{}'::jsonb
  where user_id = user_id_input
    and social_settings->>'circleId' = circle_id_input::text;

  update public.alarm_events
  set circle_id = null,
      share_successes = false,
      share_misses = false
  where user_id = user_id_input
    and circle_id = circle_id_input;

  delete from public.proof_shares
  where user_id = user_id_input
    and circle_id = circle_id_input;
end;
$$;

revoke all on function public.stop_sharing_with_circle(uuid, uuid) from public, anon, authenticated;

-- When the owner leaves, whoever joined first takes over. An empty circle is deleted.
create or replace function public.leave_circle(circle_id_input uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_id uuid := auth.uid();
  circle_row public.circles%rowtype;
  next_owner_id uuid;
begin
  if caller_id is null then
    raise exception 'Sign in to manage accountability circles.';
  end if;

  select * into circle_row
  from public.circles
  where id = circle_id_input
  for update;

  delete from public.circle_memberships
  where circle_id = circle_id_input
    and user_id = caller_id;

  if not found then
    raise exception 'You are not in this circle.';
  end if;

  perform public.stop_sharing_with_circle(circle_id_input, caller_id);

  if circle_row.owner_id <> caller_id then
    return 'left';
  end if;

  select user_id into next_owner_id
  from public.circle_memberships
  where circle_id = circle_id_input
  order by joined_at, id
  limit 1;

  if next_owner_id is null then
    delete from public.circles where id = circle_id_input;
    return 'deleted';
  end if;

  update public.circles
  set owner_id = next_owner_id
  where id = circle_id_input;

  update public.circle_memberships
  set role = 'owner'
  where circle_id = circle_id_input
    and user_id = next_owner_id;

  return 'left';
end;
$$;

revoke all on function public.leave_circle(uuid) from public, anon;
grant execute on function public.leave_circle(uuid) to authenticated;

-- Removing someone also replaces the invite code, or the old one would let them
-- straight back in. Returns the new code.
create or replace function public.remove_circle_member(circle_id_input uuid, member_id_input uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  new_invite_code text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
begin
  if auth.uid() is null then
    raise exception 'Sign in to manage accountability circles.';
  end if;

  perform 1
  from public.circles
  where id = circle_id_input
    and owner_id = auth.uid()
  for update;

  if not found then
    raise exception 'Only the circle owner can remove someone.';
  end if;

  if member_id_input = auth.uid() then
    raise exception 'Leave the circle instead of removing yourself.';
  end if;

  delete from public.circle_memberships
  where circle_id = circle_id_input
    and user_id = member_id_input;

  if not found then
    raise exception 'That person is no longer in this circle.';
  end if;

  perform public.stop_sharing_with_circle(circle_id_input, member_id_input);

  update public.circles
  set invite_code = new_invite_code
  where id = circle_id_input;

  return new_invite_code;
end;
$$;

revoke all on function public.remove_circle_member(uuid, uuid) from public, anon;
grant execute on function public.remove_circle_member(uuid, uuid) to authenticated;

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
  order by (memberships.role = 'owner') desc, memberships.joined_at, memberships.id;
$$;

revoke all on function public.list_circle_members(uuid) from public, anon;
grant execute on function public.list_circle_members(uuid) to authenticated;

-- What an invite shows before signing in: the circle and who sent it. The sender
-- comes from the link, so it only counts if they are in the circle; otherwise
-- nobody is named.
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
      limit 1
    ) as inviter_name,
    (
      select count(*)::integer
      from public.circle_memberships memberships
      where memberships.circle_id = circles.id
    ) as member_count
  from public.circles
  where circles.invite_code = lower(trim(coalesce(invite_code_input, '')))
    and trim(coalesce(invite_code_input, '')) <> '';
$$;

revoke all on function public.get_circle_invite(text, text) from public;
grant execute on function public.get_circle_invite(text, text) to anon, authenticated;
