-- Daily context, and vitals on episodes.
--
-- This is the migration that makes any future analysis interpretable rather
-- than merely suggestive.
--
-- Brain fog, lightheadedness and feeling generally strange have a long list of
-- causes that have nothing to do with food: bad sleep, alcohol the night
-- before, caffeine, stress, dehydration, illness, a new medication. None of
-- them were recorded anywhere, which means every food association the diary
-- could produce today is confounded by all of them at once. If someone sleeps
-- badly and eats pizza on the same nights, pizza takes the blame permanently
-- and nothing in the data can say otherwise.
--
-- The vitals half is narrower and more pointed. Post-meal brain fog with
-- confusion and memory trouble is a recognised presentation of reactive
-- hypoglycaemia, and a handful of glucometer readings taken at symptom onset
-- could settle that question far faster than months of food logging.

-- ---------------------------------------------------------------------------
-- daily_context
-- ---------------------------------------------------------------------------

create table foodlog.daily_context (
  id                 uuid primary key default gen_random_uuid(),
  subject_id         uuid not null references foodlog.subjects (id) on delete cascade,
  recorded_by        uuid references auth.users (id) on delete set null,
  on_date            date not null,
  sleep_hours        numeric(3, 1),
  sleep_quality      smallint,
  stress             smallint,
  alcohol_units      numeric(4, 1),
  caffeine_servings  smallint,
  exercise_minutes   smallint,
  unwell             boolean,
  medications        text[] not null default '{}',
  hydration          smallint,
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (subject_id, on_date)
);

create index daily_context_subject_date_idx
  on foodlog.daily_context (subject_id, on_date desc);

-- Every measure is nullable on purpose. A check-in that recorded only "slept
-- badly" is far more useful than one abandoned because the person could not
-- remember how many units they drank, and a form that demands all nine fields
-- is a form that gets filled in for a week and then never again.
comment on table foodlog.daily_context is
  'One row per subject per day of the non-food variables that also cause these '
  'symptoms. Without it, any food association found later is confounded and '
  'cannot be told apart from a run of bad nights.';

comment on column foodlog.daily_context.on_date is
  'The calendar date in the SUBJECT''s timezone, not the server''s and not the '
  'contributor''s. A check-in filled in at 00:30 belongs to the day that just '
  'ended for the person it describes.';

comment on column foodlog.daily_context.medications is
  'Free text rather than a coded list. A wrong drug name is a question for the '
  'doctor reading the diary; a dropdown that did not contain the right one '
  'would silently record nothing at all.';

alter table foodlog.daily_context
  add constraint daily_context_sleep_quality_range
  check (sleep_quality is null or sleep_quality between 1 and 5);

alter table foodlog.daily_context
  add constraint daily_context_stress_range
  check (stress is null or stress between 1 and 5);

alter table foodlog.daily_context
  add constraint daily_context_hydration_range
  check (hydration is null or hydration between 1 and 5);

alter table foodlog.daily_context
  add constraint daily_context_sleep_hours_range
  check (sleep_hours is null or (sleep_hours >= 0 and sleep_hours <= 24));

alter table foodlog.daily_context
  add constraint daily_context_alcohol_range
  check (alcohol_units is null or (alcohol_units >= 0 and alcohol_units <= 60));

alter table foodlog.daily_context
  add constraint daily_context_caffeine_range
  check (caffeine_servings is null or (caffeine_servings >= 0 and caffeine_servings <= 30));

alter table foodlog.daily_context
  add constraint daily_context_exercise_range
  check (exercise_minutes is null or (exercise_minutes >= 0 and exercise_minutes <= 1440));

create trigger daily_context_set_updated_at
  before update on foodlog.daily_context
  for each row execute function foodlog.set_updated_at();

create trigger daily_context_freeze_recorded_by
  before update on foodlog.daily_context
  for each row execute function foodlog.freeze_recorded_by();

-- ---------------------------------------------------------------------------
-- vitals on episodes
-- ---------------------------------------------------------------------------

alter table foodlog.episodes
  add column glucose_mmol_l numeric(4, 1),
  add column pulse_bpm      smallint,
  add column bp_systolic    smallint,
  add column bp_diastolic   smallint;

-- Stored canonically in mmol/L with the display unit as a per-account
-- preference. Two columns, or a value plus a unit, would mean every later
-- comparison had to convert first -- and the one that forgot would compare 5.5
-- against 99 and find a dramatic result.
comment on column foodlog.episodes.glucose_mmol_l is
  'Blood glucose in mmol/L, converted at the UI boundary for accounts that '
  'prefer mg/dL. Worth collecting even occasionally: post-meal brain fog with '
  'confusion is a recognised presentation of reactive hypoglycaemia, and a '
  'reading at onset answers that question directly.';

alter table foodlog.episodes
  add constraint episodes_glucose_range
  check (glucose_mmol_l is null or (glucose_mmol_l > 0 and glucose_mmol_l < 60));

alter table foodlog.episodes
  add constraint episodes_pulse_range
  check (pulse_bpm is null or (pulse_bpm between 20 and 300));

alter table foodlog.episodes
  add constraint episodes_bp_range
  check (
    (bp_systolic is null or bp_systolic between 40 and 300)
    and (bp_diastolic is null or bp_diastolic between 20 and 200)
  );

-- A lone diastolic reading is almost certainly a typo in the systolic box, and
-- a blood pressure is meaningless as half a pair.
alter table foodlog.episodes
  add constraint episodes_bp_both_or_neither
  check ((bp_systolic is null) = (bp_diastolic is null));

create type foodlog.glucose_unit as enum ('mmol_l', 'mg_dl');

alter table foodlog.profiles
  add column glucose_unit foodlog.glucose_unit not null default 'mmol_l';

comment on column foodlog.profiles.glucose_unit is
  'Display preference only -- the stored value is always mmol/L. mmol/L is '
  'standard in the UK and most of Europe, mg/dL in the US.';

-- ---------------------------------------------------------------------------
-- v_episodes has to be rebuilt, not patched
-- ---------------------------------------------------------------------------

-- `select e.*` was expanded and frozen when the view was created, so the four
-- new vitals columns are NOT visible through v_episodes until it is recreated.
-- Same trap as adding `kind` to meals in 20260812000005: nothing errors, the
-- columns are simply absent, and a query that selects one returns a PostgREST
-- 400 that reads like a client bug.

drop view foodlog.v_episodes;

create view foodlog.v_episodes
with (security_invoker = true)
as
select
  e.*,
  -- Null while the episode is ongoing. Deliberately not now() - started_at:
  -- a running clock would make the value change on every read and turn a
  -- half-finished record into what looks like a completed measurement.
  case
    when e.ended_at is null then null
    else round(extract(epoch from (e.ended_at - e.started_at)) / 60.0)::int
  end as duration_minutes,
  e.ended_at is null as is_ongoing,
  lag(e.started_at) over w as previous_episode_at,
  case
    when lag(e.started_at) over w is null then null
    else round(extract(epoch from (e.started_at - lag(e.started_at) over w)) / 60.0)::int
  end as minutes_since_previous_episode,
  last_meal.eaten_at as last_meal_at,
  case
    when last_meal.eaten_at is null then null
    else round(extract(epoch from (e.started_at - last_meal.eaten_at)) / 60.0)::int
  end as minutes_since_last_meal
from foodlog.episodes e
left join lateral (
  select m.eaten_at
  from foodlog.meals m
  -- The join key is the subject, never recorded_by -- see the note in
  -- 20260812000003.
  where m.subject_id = e.subject_id
    and m.eaten_at <= e.started_at
  order by m.eaten_at desc, m.id desc
  limit 1
) as last_meal on true
window w as (partition by e.subject_id order by e.started_at, e.id);

comment on view foodlog.v_episodes is
  'Episodes with duration, gap to the previous episode, time since the most '
  'recent preceding meal for the same subject, and any vitals recorded at '
  'onset. minutes_since_last_meal is the postprandial latency -- 15 minutes '
  'after eating and 2 hours after eating point at very different explanations. '
  'It is NOT a claim that the meal caused the episode.';

grant select on foodlog.v_episodes to authenticated;

-- ---------------------------------------------------------------------------
-- access
-- ---------------------------------------------------------------------------

alter table foodlog.daily_context enable row level security;

grant select, insert, update, delete on foodlog.daily_context to authenticated;

create policy daily_context_select_member on foodlog.daily_context
  for select to authenticated
  using (foodlog.is_member_of(subject_id));

create policy daily_context_insert_editor on foodlog.daily_context
  for insert to authenticated
  with check (
    foodlog.can_edit(subject_id)
    and recorded_by = (select auth.uid())
  );

create policy daily_context_update_editor on foodlog.daily_context
  for update to authenticated
  using (foodlog.can_edit(subject_id))
  with check (foodlog.can_edit(subject_id));

create policy daily_context_delete_editor on foodlog.daily_context
  for delete to authenticated
  using (foodlog.can_edit(subject_id));
