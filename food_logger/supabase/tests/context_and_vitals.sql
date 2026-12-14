-- Verification for daily context and episode vitals.
--
--   psql "$DATABASE_URL" -f supabase/tests/context_and_vitals.sql
--
-- Wrapped in a transaction that always rolls back, so it is safe to run against
-- a database with real data in it.

begin;

insert into auth.users (id, email, instance_id, aud, role)
values (
  '00000000-0000-0000-0000-0000000000b1',
  'context-test@example.invalid',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated'
)
on conflict (id) do nothing;

insert into foodlog.subjects (id, display_name, created_by)
values (
  '00000000-0000-0000-0000-0000000000d1',
  'Context test subject',
  '00000000-0000-0000-0000-0000000000b1'
)
on conflict (id) do nothing;

insert into foodlog.subject_members (subject_id, user_id, role)
values (
  '00000000-0000-0000-0000-0000000000d1',
  '00000000-0000-0000-0000-0000000000b1',
  'owner'
)
on conflict (subject_id, user_id) do nothing;

insert into foodlog.episodes
  (id, subject_id, recorded_by, started_at, symptoms, severity,
   glucose_mmol_l, pulse_bpm, bp_systolic, bp_diastolic)
values (
  '00000000-0000-0000-0000-000000000101',
  '00000000-0000-0000-0000-0000000000d1',
  '00000000-0000-0000-0000-0000000000b1',
  '2026-08-10 15:00:00+00',
  array['Brain fog'],
  7,
  3.4, 96, 118, 74
);

do $$
declare
  g numeric;
  p smallint;
begin
  -- Reachable THROUGH the view, not merely on the table. `select e.*` freezes
  -- the column list at creation, so a migration that added these without
  -- rebuilding v_episodes would pass every other check and silently serve a
  -- view with no vitals in it.
  select glucose_mmol_l, pulse_bpm into g, p
  from foodlog.v_episodes where id = '00000000-0000-0000-0000-000000000101';

  assert g = 3.4, format('v_episodes does not expose glucose (got %s) -- was the view rebuilt?', g);
  assert p = 96, format('expected pulse 96, got %s', p);

  raise notice 'vitals-through-view assertions passed';
end $$;

-- Half a blood pressure is a typo, not a reading.
do $$
declare
  rejected boolean := false;
begin
  begin
    insert into foodlog.episodes (subject_id, recorded_by, started_at, symptoms, bp_systolic)
    values (
      '00000000-0000-0000-0000-0000000000d1',
      '00000000-0000-0000-0000-0000000000b1',
      '2026-08-10 16:00:00+00',
      array['Dizzy'],
      130
    );
  exception when check_violation then
    rejected := true;
  end;

  assert rejected, 'a systolic reading with no diastolic was accepted';
  raise notice 'blood-pressure pairing assertion passed';
end $$;

-- One context row per subject per day, so a second check-in corrects the first
-- rather than creating a duplicate the analysis would double-count.
insert into foodlog.daily_context (subject_id, recorded_by, on_date, sleep_hours, stress)
values (
  '00000000-0000-0000-0000-0000000000d1',
  '00000000-0000-0000-0000-0000000000b1',
  '2026-08-10',
  4.5,
  4
);

do $$
declare
  n int;
  h numeric;
  rejected boolean := false;
begin
  begin
    insert into foodlog.daily_context (subject_id, recorded_by, on_date, sleep_hours)
    values (
      '00000000-0000-0000-0000-0000000000d1',
      '00000000-0000-0000-0000-0000000000b1',
      '2026-08-10',
      8
    );
  exception when unique_violation then
    rejected := true;
  end;

  assert rejected, 'a second check-in for the same day was accepted as a new row';

  -- The upsert path the app actually uses.
  insert into foodlog.daily_context (subject_id, recorded_by, on_date, sleep_hours)
  values (
    '00000000-0000-0000-0000-0000000000d1',
    '00000000-0000-0000-0000-0000000000b1',
    '2026-08-10',
    8
  )
  on conflict (subject_id, on_date) do update set sleep_hours = excluded.sleep_hours;

  select count(*), max(sleep_hours) into n, h
  from foodlog.daily_context
  where subject_id = '00000000-0000-0000-0000-0000000000d1' and on_date = '2026-08-10';

  assert n = 1, format('expected one context row for the day, got %s', n);
  assert h = 8, format('the upsert did not correct sleep_hours, got %s', h);

  -- Stress survived an update that did not mention it: a check-in that adds one
  -- field must not blank the others recorded earlier in the day.
  perform 1 from foodlog.daily_context
  where subject_id = '00000000-0000-0000-0000-0000000000d1'
    and on_date = '2026-08-10'
    and stress = 4;
  assert found, 'the partial upsert cleared a field it did not set';

  raise notice 'daily-context assertions passed';
end $$;

-- Out-of-range values are refused rather than stored as a plausible number.
do $$
declare
  rejected boolean := false;
begin
  begin
    insert into foodlog.daily_context (subject_id, recorded_by, on_date, sleep_hours)
    values (
      '00000000-0000-0000-0000-0000000000d1',
      '00000000-0000-0000-0000-0000000000b1',
      '2026-08-11',
      30
    );
  exception when check_violation then
    rejected := true;
  end;

  assert rejected, '30 hours of sleep in one day was accepted';
  raise notice 'range assertions passed';
end $$;

rollback;
