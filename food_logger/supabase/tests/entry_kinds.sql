-- Verification for entry kinds and the meal-template view.
--
-- Run against a database that has the migrations applied:
--   psql "$DATABASE_URL" -f supabase/tests/entry_kinds.sql
--
-- Wrapped in a transaction that always rolls back, so it is safe to run against
-- a database with real data in it.

begin;

insert into auth.users (id, email, instance_id, aud, role)
values (
  '00000000-0000-0000-0000-0000000000a1',
  'kinds-test@example.invalid',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated'
)
on conflict (id) do nothing;

insert into foodlog.subjects (id, display_name, created_by)
values (
  '00000000-0000-0000-0000-0000000000c1',
  'Kinds test subject',
  '00000000-0000-0000-0000-0000000000a1'
)
on conflict (id) do nothing;

insert into foodlog.subject_members (subject_id, user_id, role)
values (
  '00000000-0000-0000-0000-0000000000c1',
  '00000000-0000-0000-0000-0000000000a1',
  'owner'
)
on conflict (subject_id, user_id) do nothing;

insert into foodlog.ingredients (id, name, normalized_name) values
  ('00000000-0000-0000-0000-0000000000e1', 'Coffee',  'coffee'),
  ('00000000-0000-0000-0000-0000000000e2', 'Oats',    'oat'),
  ('00000000-0000-0000-0000-0000000000e3', 'Milk',    'milk')
on conflict (normalized_name) do nothing;

-- Breakfast at 08:00, a coffee at 10:00, lunch at 13:00.
insert into foodlog.meals (id, subject_id, recorded_by, eaten_at, kind) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000c1',
   '00000000-0000-0000-0000-0000000000a1', '2026-08-10 08:00:00+00', 'meal'),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000c1',
   '00000000-0000-0000-0000-0000000000a1', '2026-08-10 10:00:00+00', 'drink'),
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000c1',
   '00000000-0000-0000-0000-0000000000a1', '2026-08-10 13:00:00+00', 'meal');

do $$
declare
  k foodlog.entry_kind;
  v int;
begin
  -- The column must be reachable THROUGH THE VIEW, not merely on the table.
  -- `select m.*` is expanded and frozen at view-creation time, so a migration
  -- that added the column without rebuilding v_meals would pass every check
  -- except this one.
  select kind into k from foodlog.v_meals
  where id = '00000000-0000-0000-0000-0000000000f2';
  assert k = 'drink', format('v_meals does not expose kind (got %s) -- was the view rebuilt?', k);

  -- Drinks share the one gap sequence. A coffee between two meals genuinely
  -- does shorten the interval, and excluding it would overstate the fast.
  select minutes_since_previous_meal into v from foodlog.v_meals
  where id = '00000000-0000-0000-0000-0000000000f3';
  assert v = 180, format('expected 180 minutes since the coffee, got %s', v);

  select minutes_since_previous_meal into v from foodlog.v_meals
  where id = '00000000-0000-0000-0000-0000000000f2';
  assert v = 120, format('expected 120 minutes from breakfast to the coffee, got %s', v);

  raise notice 'entry-kind assertions passed';
end $$;

-- Two identical porridges on different mornings must collapse to one template.
insert into foodlog.meal_ingredients (meal_id, ingredient_id, source) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000e2', 'manual'),
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000e3', 'manual'),
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000e3', 'manual'),
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000e2', 'manual'),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000e1', 'manual');

do $$
declare
  n int;
  ids uuid[];
begin
  -- One row per meal, carrying its ingredient id set. The app collapses these
  -- into frequencies; the view's job is only to emit them.
  select count(*) into n from foodlog.v_meal_templates
  where subject_id = '00000000-0000-0000-0000-0000000000c1' and kind = 'meal';
  assert n = 2, format('expected 2 meal template rows, got %s', n);

  -- The two porridges were entered with their ingredients in opposite order,
  -- so this is what proves the signature is order-independent once sorted --
  -- otherwise the same breakfast would be offered back as two suggestions.
  select array_agg(distinct sorted) into ids from (
    select array(select unnest(ingredient_ids) order by 1) as sorted
    from foodlog.v_meal_templates
    where subject_id = '00000000-0000-0000-0000-0000000000c1' and kind = 'meal'
  ) t;
  assert array_length(ids, 1) = 1,
    format('the same meal produced %s distinct signatures', array_length(ids, 1));

  -- Drinks are kept out of meal suggestions: a coffee is already one tap away.
  select count(*) into n from foodlog.v_meal_templates
  where subject_id = '00000000-0000-0000-0000-0000000000c1' and kind = 'drink';
  assert n = 1, format('expected the drink to be its own template row, got %s', n);

  raise notice 'meal-template assertions passed';
end $$;

rollback;
