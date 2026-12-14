-- Row-level security.
--
-- Enabled in the same deployment as the tables themselves, not bolted on later:
-- an app that works with RLS missing looks identical to one where it is
-- correct, so there is no point at which "add it afterwards" gets noticed.
--
-- Access is no longer ownership. Every predicate asks "is the caller a member
-- of this row's subject, and with what role" rather than "did the caller create
-- this row", because the whole point of a subject is that several people write
-- to one timeline.

alter table foodlog.profiles            enable row level security;
alter table foodlog.subjects            enable row level security;
alter table foodlog.subject_members     enable row level security;
alter table foodlog.subject_invitations enable row level security;
alter table foodlog.meals               enable row level security;
alter table foodlog.ingredients         enable row level security;
alter table foodlog.meal_ingredients    enable row level security;
alter table foodlog.episodes            enable row level security;
alter table foodlog.ai_extractions      enable row level security;

grant select, insert, update, delete
  on foodlog.profiles, foodlog.subjects, foodlog.subject_members,
     foodlog.subject_invitations, foodlog.meals, foodlog.ingredients,
     foodlog.meal_ingredients, foodlog.episodes, foodlog.ai_extractions
  to authenticated;

-- ---------------------------------------------------------------------------
-- membership helpers
-- ---------------------------------------------------------------------------

-- `security definer` here is not a convenience, it is the thing that makes the
-- membership table usable at all. A policy that inlined
--
--   exists (select 1 from foodlog.subject_members sm where ...)
--
-- would evaluate that subquery WITH RLS APPLIED to subject_members. The moment
-- subject_members' own select policy needs to consult subject_members -- which
-- it does, because a member should be able to see who else has access --
-- Postgres raises 42P17, "infinite recursion detected in policy for relation
-- subject_members", and every query in the app fails at once. A security
-- definer function runs as its owner, skips RLS on the table it reads, and
-- breaks the cycle.
--
-- Consequences to respect:
--
--   * NEVER `alter table foodlog.subject_members force row level security`.
--     `force` applies RLS to the table owner too, which is exactly the
--     exemption these functions depend on, and restores the recursion.
--   * Nothing in subject_members' own policies may name subject_members.
--   * Dropping `security definer` from any one of these turns every policy
--     that calls it back into the recursive form.
--
-- `stable` lets the planner cache the result within a statement instead of
-- re-running it per row. Not `immutable`: expires_at is compared against now().
--
-- `set search_path = ''` with fully qualified names throughout -- a security
-- definer function with a mutable search_path is a privilege-escalation
-- primitive.

create or replace function foodlog.is_member_of(p_subject uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from foodlog.subject_members sm
    where sm.subject_id = p_subject
      and sm.user_id = (select auth.uid())
      and (sm.expires_at is null or sm.expires_at > now())
  );
$$;

create or replace function foodlog.can_edit(p_subject uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from foodlog.subject_members sm
    where sm.subject_id = p_subject
      and sm.user_id = (select auth.uid())
      and sm.role in ('owner', 'contributor')
      and (sm.expires_at is null or sm.expires_at > now())
  );
$$;

create or replace function foodlog.is_owner_of(p_subject uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from foodlog.subject_members sm
    where sm.subject_id = p_subject
      and sm.user_id = (select auth.uid())
      and sm.role = 'owner'
  );
$$;

-- Used by the profiles read policy so a shared subject's member list can show
-- who each member actually is. Same definer reasoning as above: it reads
-- subject_members, which no ordinary policy may do inline.
create or replace function foodlog.shares_subject_with(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from foodlog.subject_members mine
    join foodlog.subject_members theirs on theirs.subject_id = mine.subject_id
    where mine.user_id = (select auth.uid())
      and theirs.user_id = p_user
  );
$$;

-- Set-returning forms, for predicates that must not be correlated with the row
-- being checked. The storage policies need this: casting an attacker-supplied
-- path segment to uuid inside a policy can throw rather than return false.
create or replace function foodlog.readable_subjects()
returns table (subject_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select sm.subject_id
  from foodlog.subject_members sm
  where sm.user_id = (select auth.uid())
    and (sm.expires_at is null or sm.expires_at > now());
$$;

create or replace function foodlog.writable_subjects()
returns table (subject_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select sm.subject_id
  from foodlog.subject_members sm
  where sm.user_id = (select auth.uid())
    and sm.role in ('owner', 'contributor')
    and (sm.expires_at is null or sm.expires_at > now());
$$;

-- EXECUTE defaults to PUBLIC, and these are reachable as RPCs over PostgREST.
-- Revoking first and granting explicitly is the difference between "anonymous
-- callers happen not to be able to do anything useful with this" and "anonymous
-- callers cannot call it".
revoke execute on function foodlog.is_member_of(uuid)      from public, anon;
revoke execute on function foodlog.can_edit(uuid)          from public, anon;
revoke execute on function foodlog.is_owner_of(uuid)       from public, anon;
revoke execute on function foodlog.shares_subject_with(uuid) from public, anon;
revoke execute on function foodlog.readable_subjects()     from public, anon;
revoke execute on function foodlog.writable_subjects()     from public, anon;
revoke execute on function foodlog.create_subject(text, text) from public, anon;
revoke execute on function foodlog.invite_member(uuid, text, foodlog.subject_role, timestamptz)
  from public, anon;

grant execute on function foodlog.is_member_of(uuid)      to authenticated;
grant execute on function foodlog.can_edit(uuid)          to authenticated;
grant execute on function foodlog.is_owner_of(uuid)       to authenticated;
grant execute on function foodlog.shares_subject_with(uuid) to authenticated;
grant execute on function foodlog.readable_subjects()     to authenticated;
grant execute on function foodlog.writable_subjects()     to authenticated;
grant execute on function foodlog.create_subject(text, text) to authenticated;
grant execute on function foodlog.invite_member(uuid, text, foodlog.subject_role, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------

-- `using` governs which rows are visible to read/update/delete; `with check`
-- governs what may be written. Both are needed on insert/update, otherwise a
-- user can read only their own rows but write rows owned by someone else.

create policy profiles_select_own on foodlog.profiles
  for select to authenticated
  using (id = (select auth.uid()));

create policy profiles_update_own on foodlog.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Members of a shared subject can see each other's profile row, which is how
-- the member list renders an email address rather than a uuid. Policies are
-- permissive and OR together, so this widens profiles_select_own rather than
-- replacing it. The row holds an email and a timezone and nothing else -- no
-- meals, no episodes -- so this is the whole of what co-membership discloses.
create policy profiles_select_comember on foodlog.profiles
  for select to authenticated
  using (foodlog.shares_subject_with(id));

-- ---------------------------------------------------------------------------
-- subjects
-- ---------------------------------------------------------------------------

create policy subjects_select_member on foodlog.subjects
  for select to authenticated
  using (foodlog.is_member_of(id));

create policy subjects_update_owner on foodlog.subjects
  for update to authenticated
  using (foodlog.is_owner_of(id))
  with check (foodlog.is_owner_of(id));

create policy subjects_delete_owner on foodlog.subjects
  for delete to authenticated
  using (foodlog.is_owner_of(id));

-- Deliberately NO insert policy: see foodlog.create_subject(), which creates
-- the subject and its first owner membership in one indivisible call.

-- ---------------------------------------------------------------------------
-- subject_members
-- ---------------------------------------------------------------------------

create policy subject_members_select_member on foodlog.subject_members
  for select to authenticated
  using (foodlog.is_member_of(subject_id));

create policy subject_members_insert_owner on foodlog.subject_members
  for insert to authenticated
  with check (foodlog.is_owner_of(subject_id));

create policy subject_members_update_owner on foodlog.subject_members
  for update to authenticated
  using (foodlog.is_owner_of(subject_id))
  with check (foodlog.is_owner_of(subject_id));

-- An owner may remove anyone; anyone may remove themselves, which is how a
-- contributor leaves and how a doctor declines access. The constraint trigger
-- below stops the last owner from leaving and orphaning the subject.
create policy subject_members_delete_owner on foodlog.subject_members
  for delete to authenticated
  using (foodlog.is_owner_of(subject_id) or user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- subject_invitations
-- ---------------------------------------------------------------------------

create policy subject_invitations_select_owner on foodlog.subject_invitations
  for select to authenticated
  using (foodlog.is_owner_of(subject_id));

create policy subject_invitations_insert_owner on foodlog.subject_invitations
  for insert to authenticated
  with check (foodlog.is_owner_of(subject_id) and invited_by = (select auth.uid()));

create policy subject_invitations_delete_owner on foodlog.subject_invitations
  for delete to authenticated
  using (foodlog.is_owner_of(subject_id));

-- ---------------------------------------------------------------------------
-- meals
-- ---------------------------------------------------------------------------

create policy meals_select_member on foodlog.meals
  for select to authenticated
  using (foodlog.is_member_of(subject_id));

-- recorded_by is pinned to the caller rather than merely defaulted. An
-- attribution column a client can set to any value records nothing.
create policy meals_insert_editor on foodlog.meals
  for insert to authenticated
  with check (
    foodlog.can_edit(subject_id)
    and recorded_by = (select auth.uid())
  );

create policy meals_update_editor on foodlog.meals
  for update to authenticated
  using (foodlog.can_edit(subject_id))
  with check (foodlog.can_edit(subject_id));

create policy meals_delete_editor on foodlog.meals
  for delete to authenticated
  using (foodlog.can_edit(subject_id));

-- ---------------------------------------------------------------------------
-- ingredients (shared dictionary)
-- ---------------------------------------------------------------------------

-- Readable and insertable by any signed-in user. This table holds food names
-- and nothing else -- no subject_id, no link to who ate what -- so sharing it
-- leaks nothing while letting the canonical vocabulary accumulate across
-- households. The privacy-bearing link is meal_ingredients, which is locked
-- down below.
--
-- Deliberately no update or delete policy: renaming or removing a canonical
-- ingredient would silently rewrite the meaning of every historical meal that
-- referenced it. Corrections belong at the meal_ingredients level.

create policy ingredients_select_all on foodlog.ingredients
  for select to authenticated
  using (true);

create policy ingredients_insert_any on foodlog.ingredients
  for insert to authenticated
  with check (true);

-- ---------------------------------------------------------------------------
-- meal_ingredients
-- ---------------------------------------------------------------------------

-- Ownership is indirect -- this table has no subject_id of its own, so every
-- policy resolves it through the parent meal. Denormalizing subject_id onto it
-- would make these predicates marginally cheaper and introduce a way for parent
-- and child to disagree about whose meal it is.

create policy meal_ingredients_select_member on foodlog.meal_ingredients
  for select to authenticated
  using (
    exists (
      select 1 from foodlog.meals m
      where m.id = meal_ingredients.meal_id
        and foodlog.is_member_of(m.subject_id)
    )
  );

create policy meal_ingredients_insert_editor on foodlog.meal_ingredients
  for insert to authenticated
  with check (
    exists (
      select 1 from foodlog.meals m
      where m.id = meal_ingredients.meal_id
        and foodlog.can_edit(m.subject_id)
    )
  );

create policy meal_ingredients_update_editor on foodlog.meal_ingredients
  for update to authenticated
  using (
    exists (
      select 1 from foodlog.meals m
      where m.id = meal_ingredients.meal_id
        and foodlog.can_edit(m.subject_id)
    )
  )
  with check (
    exists (
      select 1 from foodlog.meals m
      where m.id = meal_ingredients.meal_id
        and foodlog.can_edit(m.subject_id)
    )
  );

create policy meal_ingredients_delete_editor on foodlog.meal_ingredients
  for delete to authenticated
  using (
    exists (
      select 1 from foodlog.meals m
      where m.id = meal_ingredients.meal_id
        and foodlog.can_edit(m.subject_id)
    )
  );

-- ---------------------------------------------------------------------------
-- episodes
-- ---------------------------------------------------------------------------

create policy episodes_select_member on foodlog.episodes
  for select to authenticated
  using (foodlog.is_member_of(subject_id));

create policy episodes_insert_editor on foodlog.episodes
  for insert to authenticated
  with check (
    foodlog.can_edit(subject_id)
    and recorded_by = (select auth.uid())
  );

create policy episodes_update_editor on foodlog.episodes
  for update to authenticated
  using (foodlog.can_edit(subject_id))
  with check (foodlog.can_edit(subject_id));

create policy episodes_delete_editor on foodlog.episodes
  for delete to authenticated
  using (foodlog.can_edit(subject_id));

-- ---------------------------------------------------------------------------
-- ai_extractions
-- ---------------------------------------------------------------------------

-- Read-only to the client. Rows are written server-side with the service-role
-- key, which bypasses RLS; there is no legitimate reason for a browser to forge
-- an audit record of what a model returned.

create policy ai_extractions_select_member on foodlog.ai_extractions
  for select to authenticated
  using (
    exists (
      select 1 from foodlog.meals m
      where m.id = ai_extractions.meal_id
        and foodlog.is_member_of(m.subject_id)
    )
  );

-- ---------------------------------------------------------------------------
-- a subject must always keep an owner
-- ---------------------------------------------------------------------------

-- Without this, an owner who taps "leave" orphans the subject: nobody can
-- rename it, invite to it, or revoke the doctor's access ever again, and RLS
-- means nobody can repair it without the service role.
create or replace function foodlog.assert_subject_keeps_an_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_subjects uuid[];
  v_subject  uuid;
begin
  -- NEW is unassigned in a DELETE trigger, so it is selected by TG_OP rather
  -- than coalesced -- reading new.subject_id on a delete raises "record new is
  -- not assigned yet".
  --
  -- An UPDATE that moves a membership between subjects can strand the one it
  -- left, so both ends are checked when they differ.
  if tg_op = 'DELETE' then
    v_subjects := array[old.subject_id];
  elsif old.subject_id is distinct from new.subject_id then
    v_subjects := array[old.subject_id, new.subject_id];
  else
    v_subjects := array[new.subject_id];
  end if;

  foreach v_subject in array v_subjects loop
    -- Deferred to commit, so when the subject itself was deleted the cascade
    -- has already removed it and there is nothing left to own.
    if exists (select 1 from foodlog.subjects s where s.id = v_subject) then
      if not exists (
        select 1 from foodlog.subject_members sm
        where sm.subject_id = v_subject
          and sm.role = 'owner'
      ) then
        raise exception 'a subject must always have at least one owner';
      end if;
    end if;
  end loop;

  return null;
end;
$$;

create constraint trigger subject_members_keep_owner
  after delete or update on foodlog.subject_members
  deferrable initially deferred
  for each row execute function foodlog.assert_subject_keeps_an_owner();
