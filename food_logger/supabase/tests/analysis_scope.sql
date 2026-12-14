-- Two subjects must never contaminate each other's analysis.
--
--   psql "$DATABASE_URL" -f supabase/tests/analysis_scope.sql
--
-- The failure this guards against is silent and severe: if the ingredient
-- history aggregated across subjects, one person's episodes would be counted
-- against another person's meals, and the resulting report would be confidently
-- about nobody. It would also look completely normal on a single-subject
-- deployment, which is every deployment until the day it is not.
--
-- Wrapped in a transaction that always rolls back.

begin;

insert into auth.users (id, email, instance_id, aud, role)
values
  ('00000000-0000-0000-0000-0000000000f1', 'scope-a@example.invalid',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000f2', 'scope-b@example.invalid',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated')
on conflict (id) do nothing;

insert into foodlog.subjects (id, display_name, created_by) values
  ('00000000-0000-0000-0000-0000000000a1', 'Subject A', '00000000-0000-0000-0000-0000000000f1'),
  ('00000000-0000-0000-0000-0000000000a2', 'Subject B', '00000000-0000-0000-0000-0000000000f2')
on conflict (id) do nothing;

insert into foodlog.subject_members (subject_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000f1', 'owner'),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000f2', 'owner')
on conflict (subject_id, user_id) do nothing;

insert into foodlog.ingredients (id, name, normalized_name)
values ('00000000-0000-0000-0000-0000000000b9', 'Scope test oil', 'scope test oil')
on conflict (normalized_name) do nothing;

-- BOTH subjects eat the same ingredient at the same moment.
insert into foodlog.meals (id, subject_id, recorded_by, eaten_at) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000a1',
   '00000000-0000-0000-0000-0000000000f1', '2026-08-10 12:00:00+00'),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000a2',
   '00000000-0000-0000-0000-0000000000f2', '2026-08-10 12:00:00+00');

insert into foodlog.meal_ingredients (meal_id, ingredient_id, source) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b9', 'manual'),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000b9', 'manual');

-- Only subject A has an episode afterwards.
insert into foodlog.episodes (subject_id, recorded_by, started_at, symptoms)
values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000f1',
        '2026-08-10 13:00:00+00', array['Brain fog']);

do $$
declare
  a_exposures int;
  a_followed  int;
  b_exposures int;
  b_followed  int;
begin
  select exposures, followed_by_episode into a_exposures, a_followed
  from foodlog.v_ingredient_history
  where subject_id = '00000000-0000-0000-0000-0000000000a1'
    and ingredient_id = '00000000-0000-0000-0000-0000000000b9';

  select exposures, followed_by_episode into b_exposures, b_followed
  from foodlog.v_ingredient_history
  where subject_id = '00000000-0000-0000-0000-0000000000a2'
    and ingredient_id = '00000000-0000-0000-0000-0000000000b9';

  -- One row each, not one combined row of two exposures.
  assert a_exposures = 1, format('subject A should have 1 exposure, got %s', a_exposures);
  assert b_exposures = 1, format('subject B should have 1 exposure, got %s', b_exposures);

  -- The episode belongs to A alone. If this leaks, B is told a food precedes
  -- symptoms they have never had.
  assert a_followed = 1, format('subject A should have 1 followed exposure, got %s', a_followed);
  assert b_followed = 0, format(
    'subject B was credited with %s of subject A''s episodes -- the history view '
    'is aggregating across subjects', b_followed);

  raise notice 'analysis-scope assertions passed';
end $$;

rollback;
