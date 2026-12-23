-- Deleting an account. Everything a person owns already goes with their row in
-- auth.users, but that includes any circle they own, for everyone in it. So their
-- circles are handed over first, the same way as when an owner leaves.

-- What leave_circle did, for a person given by id. It takes no caller, so only
-- the functions below may run it. Returns null if they had no part in the circle.
create or replace function public.end_circle_membership(circle_id_input uuid, user_id_input uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  circle_row public.circles%rowtype;
  next_owner_id uuid;
  was_member boolean;
begin
  select * into circle_row
  from public.circles
  where id = circle_id_input
  for update;

  delete from public.circle_memberships
  where circle_id = circle_id_input
    and user_id = user_id_input;

  was_member := found;

  if not was_member and circle_row.owner_id is distinct from user_id_input then
    return null;
  end if;

  perform public.stop_sharing_with_circle(circle_id_input, user_id_input);

  if circle_row.owner_id <> user_id_input then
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

revoke all on function public.end_circle_membership(uuid, uuid) from public, anon, authenticated;

-- Same name, answers and errors as before, so app versions already out keep working.
create or replace function public.leave_circle(circle_id_input uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  result text;
begin
  if auth.uid() is null then
    raise exception 'Sign in to manage accountability circles.';
  end if;

  if not public.is_circle_member(circle_id_input) then
    raise exception 'You are not in this circle.';
  end if;

  result := public.end_circle_membership(circle_id_input, auth.uid());

  if result is null then
    raise exception 'You are not in this circle.';
  end if;

  return result;
end;
$$;

revoke all on function public.leave_circle(uuid) from public, anon;
grant execute on function public.leave_circle(uuid) to authenticated;

-- A trigger rather than a step in the server function, so it is part of the same
-- transaction: either the account goes and its circles are handed over, or neither
-- happens. It also covers an account deleted from the Supabase dashboard.
create or replace function public.hand_over_circles_before_account_deletion()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  affected_circle_id uuid;
begin
  for affected_circle_id in
    select circles.id
    from public.circles
    where circles.owner_id = old.id
      or exists (
        select 1
        from public.circle_memberships memberships
        where memberships.circle_id = circles.id
          and memberships.user_id = old.id
      )
    order by circles.id
  loop
    perform public.end_circle_membership(affected_circle_id, old.id);
  end loop;

  return old;
end;
$$;

revoke all on function public.hand_over_circles_before_account_deletion() from public, anon, authenticated;

drop trigger if exists hand_over_circles_before_account_deletion on auth.users;
create trigger hand_over_circles_before_account_deletion
before delete on auth.users
for each row
execute function public.hand_over_circles_before_account_deletion();
