-- Verification for the derived timing views.
--
-- Run against a database that has the migrations applied:
--   psql "$DATABASE_URL" -f supabase/tests/timing_views.sql
--
-- Wrapped in a transaction that always rolls back, so it is safe to run against
-- a database with real data in it.

begin;

-- Two throwaway accounts and one subject they both log for. Modelling both
-- contributors is the whole point: the intervals below must be computed across
-- the subject's timeline, not per whoever typed each row in.
insert into auth.users (id, email, instance_id, aud, role)
values
  (
    '00000000-0000-0000-0000-0000000000aa',
    'timing-test-patient@example.invalid',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated'
  ),
  (
    '00000000-0000-0000-0000-0000000000bb',
    'timing-test-carer@example.invalid',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated'
  )
on conflict (id) do nothing;

-- The trigger on auth.users provisions a subject per new account. These tests
-- need a specific subject id shared by both, so create it directly.
insert into foodlog.subjects (id, display_name, timezone, created_by)
values (
  '00000000-0000-0000-0000-0000000000cc',
  'Timing test subject',
  'UTC',
  '00000000-0000-0000-0000-0000000000aa'
)
on conflict (id) do nothing;

insert into foodlog.subject_members (subject_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000000cc', '00000000-0000-0000-0000-0000000000aa', 'owner'),
  ('00000000-0000-0000-0000-0000000000cc', '00000000-0000-0000-0000-0000000000bb', 'contributor')
on conflict (subject_id, user_id) do nothing;

-- The sequence from the plan: two meals, then an episode 45 minutes after the
-- second one, lasting 35 minutes.
--
-- Note the two meals are recorded by DIFFERENT accounts. If the view ever
-- regresses to partitioning by recorded_by, the gap assertion below fails --
-- which is the entire reason these fixtures use two users.
insert into foodlog.meals (id, subject_id, recorded_by, eaten_at) values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000cc',
   '00000000-0000-0000-0000-0000000000aa', '2026-08-09 09:00:00+00'),
  ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000cc',
   '00000000-0000-0000-0000-0000000000bb', '2026-08-09 13:30:00+00');

insert into foodlog.episodes (id, subject_id, recorded_by, started_at, ended_at, symptoms, severity) values
  ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-0000000000cc',
   '00000000-0000-0000-0000-0000000000aa',
   '2026-08-09 14:15:00+00', '2026-08-09 14:50:00+00', array['Brain fog'], 6);

do $$
declare
  v int;
begin
  -- 09:00 -> 13:30 is 270 minutes, ACROSS two different contributors.
  select minutes_since_previous_meal into v
  from foodlog.v_meals where id = '00000000-0000-0000-0000-000000000002';
  assert v = 270, format(
    'cross-contributor gap broken: expected minutes_since_previous_meal 270, got %s. '
    'A null here means v_meals is partitioning by recorded_by instead of subject_id.', v);

  -- The subject's first meal has no predecessor: null, NOT zero.
  select minutes_since_previous_meal into v
  from foodlog.v_meals where id = '00000000-0000-0000-0000-000000000001';
  assert v is null, format('expected null for the first meal, got %s', v);

  -- 13:30 -> 14:15 is 45 minutes. The meal was logged by the carer and the
  -- episode by the patient, so this also proves the lateral join keys on the
  -- subject rather than the author.
  select minutes_since_last_meal into v
  from foodlog.v_episodes where id = '00000000-0000-0000-0000-000000000011';
  assert v = 45, format(
    'expected minutes_since_last_meal 45, got %s. A null here means the lateral '
    'join in v_episodes is matching on recorded_by.', v);

  -- 14:15 -> 14:50 is 35 minutes.
  select duration_minutes into v
  from foodlog.v_episodes where id = '00000000-0000-0000-0000-000000000011';
  assert v = 35, format('expected duration_minutes 35, got %s', v);

  raise notice 'baseline assertions passed';
end $$;

-- The point of using views rather than stored columns: correcting a meal time
-- must move every derived value that depends on it, with no recalculation step.
update foodlog.meals
set eaten_at = '2026-08-09 12:30:00+00'
where id = '00000000-0000-0000-0000-000000000002';

do $$
declare
  v int;
begin
  -- 09:00 -> 12:30 is now 210 minutes.
  select minutes_since_previous_meal into v
  from foodlog.v_meals where id = '00000000-0000-0000-0000-000000000002';
  assert v = 210, format('expected 210 after edit, got %s', v);

  -- 12:30 -> 14:15 is now 105 minutes.
  select minutes_since_last_meal into v
  from foodlog.v_episodes where id = '00000000-0000-0000-0000-000000000011';
  assert v = 105, format('expected 105 after edit, got %s', v);

  raise notice 'edit-propagation assertions passed';
end $$;

-- Attribution must survive an edit. The insert policy pins recorded_by to the
-- author; freeze_recorded_by stops any later update from rewriting it, which is
-- what makes the column evidence rather than decoration.
update foodlog.meals
set recorded_by = '00000000-0000-0000-0000-0000000000aa'
where id = '00000000-0000-0000-0000-000000000002';

do $$
declare
  who uuid;
begin
  select recorded_by into who
  from foodlog.meals where id = '00000000-0000-0000-0000-000000000002';
  assert who = '00000000-0000-0000-0000-0000000000bb', format(
    'recorded_by was rewritten to %s; foodlog.freeze_recorded_by is not firing', who);

  raise notice 'attribution-immutability assertion passed';
end $$;

-- An ongoing episode must report null duration, not zero and not a value
-- derived from now() that grows every time the row is read.
insert into foodlog.episodes (id, subject_id, recorded_by, started_at, ended_at, symptoms) values
  ('00000000-0000-0000-0000-000000000012', '00000000-0000-0000-0000-0000000000cc',
   '00000000-0000-0000-0000-0000000000bb',
   '2026-08-09 18:00:00+00', null, array['Dizzy']);

do $$
declare
  d int;
  ongoing boolean;
  gap int;
begin
  select duration_minutes, is_ongoing into d, ongoing
  from foodlog.v_episodes where id = '00000000-0000-0000-0000-000000000012';
  assert d is null, format('ongoing episode should have null duration, got %s', d);
  assert ongoing, 'ongoing episode should report is_ongoing = true';

  -- 14:15 -> 18:00 is 225 minutes between episode starts, again across two
  -- different contributors.
  select minutes_since_previous_episode into gap
  from foodlog.v_episodes where id = '00000000-0000-0000-0000-000000000012';
  assert gap = 225, format('expected minutes_since_previous_episode 225, got %s', gap);

  raise notice 'ongoing-episode assertions passed';
end $$;

-- An episode with no meal before it has no latency to report.
insert into foodlog.episodes (id, subject_id, recorded_by, started_at, symptoms) values
  ('00000000-0000-0000-0000-000000000013', '00000000-0000-0000-0000-0000000000cc',
   '00000000-0000-0000-0000-0000000000aa',
   '2026-08-08 06:00:00+00', array['Fatigue']);

do $$
declare
  v int;
begin
  select minutes_since_last_meal into v
  from foodlog.v_episodes where id = '00000000-0000-0000-0000-000000000013';
  assert v is null, format('expected null when no meal precedes the episode, got %s', v);

  raise notice 'no-preceding-meal assertion passed';
end $$;

-- A second subject must not leak into the first one's intervals. This is the
-- failure that RLS would normally hide in single-subject testing: the view is
-- queried here as the table owner, so only the partitioning protects it.
insert into foodlog.subjects (id, display_name, created_by)
values (
  '00000000-0000-0000-0000-0000000000dd',
  'Other timing subject',
  '00000000-0000-0000-0000-0000000000aa'
)
on conflict (id) do nothing;

insert into foodlog.meals (id, subject_id, recorded_by, eaten_at) values
  ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000dd',
   '00000000-0000-0000-0000-0000000000aa', '2026-08-09 13:00:00+00');

do $$
declare
  v int;
begin
  -- The other subject's only meal has no predecessor of its own, even though
  -- the first subject has meals both before and after it.
  select minutes_since_previous_meal into v
  from foodlog.v_meals where id = '00000000-0000-0000-0000-000000000003';
  assert v is null, format(
    'subjects are bleeding into each other: expected null, got %s', v);

  raise notice 'subject-isolation assertion passed';
end $$;

-- The membership helpers must be security definer, or every policy that calls
-- them recurses into subject_members and the whole app returns 42P17.
do $$
declare
  bad text;
begin
  select string_agg(p.proname, ', ') into bad
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'foodlog'
    and p.proname in ('is_member_of', 'can_edit', 'is_owner_of',
                      'readable_subjects', 'writable_subjects')
    and not p.prosecdef;

  assert bad is null, format('membership helpers not security definer: %s', bad);
  raise notice 'membership-helper assertion passed';
end $$;

-- Confirm both views actually carry security_invoker. Without it they run as
-- their owner and bypass RLS entirely -- a full leak of every subject's history
-- that is invisible until a second subject exists.
do $$
declare
  bad text;
begin
  select string_agg(c.relname, ', ') into bad
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'foodlog'
    and c.relkind = 'v'
    and coalesce(
      (select option_value
       from pg_options_to_table(c.reloptions)
       where option_name = 'security_invoker'),
      'false'
    ) <> 'true';

  assert bad is null, format('views missing security_invoker: %s', bad);
  raise notice 'security_invoker assertion passed';
end $$;

rollback;
