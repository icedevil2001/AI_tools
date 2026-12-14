-- Derived timing.
--
-- Every interval the app displays is computed here rather than stored as a
-- column. The reason is edits: people log meals late and correct the time
-- afterwards, and the moment that happens, any stored gap downstream of the
-- edited row becomes silently wrong with nothing to flag it. A view recomputes
-- from the underlying timestamps on every read, so the numbers cannot disagree
-- with the data they describe.
--
-- security_invoker = true is load-bearing. Without it a view executes with its
-- OWNER's privileges and bypasses the RLS on the tables underneath -- these two
-- views would then return every subject's meal and symptom history to anyone
-- who queried them. It is invisible in single-user testing, which is exactly
-- what makes it dangerous.
--
-- Two mechanical notes for anyone changing these:
--
--   * `select m.*` is expanded and FROZEN at view-creation time. Adding a
--     column to foodlog.meals does not add it here. The views must be dropped
--     and recreated, never patched.
--   * Do not reach for `create or replace view` to do that. It refuses to
--     reorder or remove columns, and supabase/tests/validate_sql.py matches the
--     literal `create view` -- so a view written that way skips the
--     security_invoker check entirely and the validator still prints OK.

-- ---------------------------------------------------------------------------
-- v_meals
-- ---------------------------------------------------------------------------

create view foodlog.v_meals
with (security_invoker = true)
as
select
  m.*,
  lag(m.eaten_at) over w as previous_meal_at,
  case
    when lag(m.eaten_at) over w is null then null
    else round(extract(epoch from (m.eaten_at - lag(m.eaten_at) over w)) / 60.0)::int
  end as minutes_since_previous_meal
from foodlog.meals m
-- Partition by SUBJECT, never by recorded_by. Partitioning by whoever typed the
-- row in would give each contributor a private gap sequence over the same body:
-- a lunch logged by one family member and a dinner logged by another would
-- never see each other, and every interval on screen would be silently too
-- long while still looking entirely plausible.
--
-- m.id is a tiebreak, not decoration. Two people logging the same minute would
-- otherwise make lag() non-deterministic, so the same query could return
-- different gaps on successive reads.
window w as (partition by m.subject_id order by m.eaten_at, m.id);

comment on view foodlog.v_meals is
  'Meals with the gap to the preceding meal FOR THE SAME SUBJECT, regardless of '
  'which member recorded either one. minutes_since_previous_meal is null for '
  'the subject''s first meal -- render that as "--", not as zero.';

-- ---------------------------------------------------------------------------
-- v_episodes
-- ---------------------------------------------------------------------------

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
  -- The join key is the subject. Matching on recorded_by instead would mean an
  -- episode one person logged could not see the meal another logged an hour
  -- earlier, and minutes_since_last_meal -- the single most clinically
  -- interesting number this app produces -- would come back null or point at
  -- the wrong meal.
  where m.subject_id = e.subject_id
    and m.eaten_at <= e.started_at
  order by m.eaten_at desc, m.id desc
  limit 1
) as last_meal on true
window w as (partition by e.subject_id order by e.started_at, e.id);

comment on view foodlog.v_episodes is
  'Episodes with duration, gap to the previous episode, and time since the '
  'most recent preceding meal for the same subject. minutes_since_last_meal is '
  'the postprandial latency -- 15 minutes after eating and 2 hours after eating '
  'point at very different explanations, and it costs nothing to collect '
  'because it falls out of timestamps already being entered. It is NOT a claim '
  'that the meal caused the episode.';

-- Caveat that belongs with the data, not just the docs: these gaps are only as
-- good as the logging. A skipped meal inflates the next
-- minutes_since_previous_meal and nothing here can detect that. Shared logging
-- adds a second failure mode in the opposite direction -- two people recording
-- the same lunch produce a real zero-minute gap -- which is why the timeline
-- surfaces recorded_by. Do not present derived gaps to a clinician as though
-- they were measured.

grant select on foodlog.v_meals, foodlog.v_episodes to authenticated;
