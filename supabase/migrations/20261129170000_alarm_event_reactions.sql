-- Circle Cheers: one toggleable reaction per member per shared clear.
create table if not exists public.alarm_event_reactions (
  id uuid primary key default gen_random_uuid(),
  event_id text not null references public.alarm_events (id) on delete cascade,
  circle_id uuid not null references public.circles (id) on delete cascade,
  actor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  reaction_type text not null default 'cheer' check (reaction_type in ('cheer', 'fire', 'proud')),
  created_at timestamptz not null default timezone('utc', now()),
  constraint alarm_event_reactions_event_actor_key unique (event_id, actor_id)
);

-- event_id lookups (feed hydration, FK cascades) use the leading column of the unique index above.
create index if not exists alarm_event_reactions_circle_id_idx
on public.alarm_event_reactions (circle_id);

create index if not exists alarm_event_reactions_actor_id_idx
on public.alarm_event_reactions (actor_id);

alter table public.alarm_event_reactions enable row level security;

-- Reactions are immutable: toggle = delete + insert. No UPDATE/TRUNCATE for clients.
revoke all on table public.alarm_event_reactions from anon, authenticated;
grant select, insert, delete on table public.alarm_event_reactions to authenticated;

drop policy if exists "alarm_event_reactions_select_circle_members" on public.alarm_event_reactions;
create policy "alarm_event_reactions_select_circle_members"
on public.alarm_event_reactions
for select
to authenticated
using (
  exists (
    select 1
    from public.circle_memberships memberships
    where memberships.circle_id = alarm_event_reactions.circle_id
      and memberships.user_id = (select auth.uid())
  )
);

drop policy if exists "alarm_event_reactions_insert_own_member" on public.alarm_event_reactions;
create policy "alarm_event_reactions_insert_own_member"
on public.alarm_event_reactions
for insert
to authenticated
with check (
  actor_id = (select auth.uid())
  and exists (
    select 1
    from public.circle_memberships memberships
    where memberships.circle_id = alarm_event_reactions.circle_id
      and memberships.user_id = (select auth.uid())
  )
  -- Only shared clears in this same circle, and never your own.
  and exists (
    select 1
    from public.alarm_events events
    where events.id = alarm_event_reactions.event_id
      and events.circle_id = alarm_event_reactions.circle_id
      and events.outcome = 'confirmed'
      and events.share_successes
      and events.user_id <> (select auth.uid())
  )
);

drop policy if exists "alarm_event_reactions_delete_own_member" on public.alarm_event_reactions;
create policy "alarm_event_reactions_delete_own_member"
on public.alarm_event_reactions
for delete
to authenticated
using (
  actor_id = (select auth.uid())
  and exists (
    select 1
    from public.circle_memberships memberships
    where memberships.circle_id = alarm_event_reactions.circle_id
      and memberships.user_id = (select auth.uid())
  )
);
