-- What this subject has actually eaten before an episode.
--
-- This is the RED flag, and it is a different kind of statement from the orange
-- one in lib/ingredients/concerns.ts. Orange is general knowledge, identical for
-- everybody, and fixed. Red is this person's own history, and it must change as
-- the diary fills up -- an ingredient that looks suspicious after three meals
-- routinely stops looking suspicious after thirty.
--
-- A view rather than a stored score, for the same reason the timing intervals
-- are views: the moment a meal time is corrected, or an episode is deleted, a
-- stored score is silently wrong and nothing flags it. Recomputing on every read
-- costs a table scan of a household's lifetime of meals -- thousands of rows --
-- and cannot disagree with the data underneath it.
--
-- IMPORTANT, and the UI must carry it: this is co-occurrence in time, not cause.
-- Someone who eats bread with every meal will show bread before every episode.
-- The numerator and denominator are both exposed here precisely so that no
-- surface can show one without the other.

create view foodlog.v_ingredient_history
with (security_invoker = true)
as
select
  m.subject_id,
  mi.ingredient_id,
  count(*) as exposures,
  count(*) filter (
    where exists (
      select 1
      from foodlog.episodes e
      where e.subject_id = m.subject_id
        and e.started_at > m.eaten_at
        -- Six hours: long enough to cover a delayed reaction to a meal, short
        -- enough that it is not simply "some time later that day". Delayed
        -- responses beyond this exist and this window will miss them, which is
        -- a limitation of the flag, not a claim that they do not happen.
        and e.started_at <= m.eaten_at + interval '6 hours'
    )
  ) as followed_by_episode,
  max(m.eaten_at) filter (
    where exists (
      select 1
      from foodlog.episodes e
      where e.subject_id = m.subject_id
        and e.started_at > m.eaten_at
        and e.started_at <= m.eaten_at + interval '6 hours'
    )
  ) as last_followed_at
from foodlog.meals m
join foodlog.meal_ingredients mi on mi.meal_id = m.id
group by m.subject_id, mi.ingredient_id;

comment on view foodlog.v_ingredient_history is
  'Per subject and ingredient: how many times it was eaten, and how many of '
  'those were followed by a symptom episode within six hours. Co-occurrence in '
  'time only. An ingredient eaten at every meal will precede every episode '
  'without having anything to do with it, which is why exposures is returned '
  'alongside and why no screen may show one number without the other.';

grant select on foodlog.v_ingredient_history to authenticated;
