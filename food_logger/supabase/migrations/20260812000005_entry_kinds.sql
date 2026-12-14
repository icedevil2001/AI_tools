-- Entry kinds, and a template view for re-logging.
--
-- Drinks were always loggable -- a coffee is a meal with one ingredient -- but
-- entering one took as many taps as a roast dinner, so in practice they went
-- unlogged. Caffeine and alcohol are two of the more plausible things behind
-- post-meal brain fog, which makes "too tedious to record" an expensive
-- property for the app to have.
--
-- The kind is a label on a meal rather than a separate table. Splitting drinks
-- out would fork every query that walks the timeline, and would turn "minutes
-- since the last thing that entered your body" -- the number the episode screen
-- shows -- into a union of two tables instead of one indexed scan.

create type foodlog.entry_kind as enum ('meal', 'drink', 'snack', 'supplement');

alter table foodlog.meals
  add column kind foodlog.entry_kind not null default 'meal';

comment on column foodlog.meals.kind is
  'What sort of intake this was. Everything is stored in one table so the '
  'timeline and the derived gaps stay a single ordered sequence.';

-- ---------------------------------------------------------------------------
-- v_meals has to be rebuilt, not patched
-- ---------------------------------------------------------------------------

-- `select m.*` was expanded and frozen when the view was created, so the new
-- `kind` column is NOT visible through v_meals until the view is recreated.
-- This is the trap called out in 20260812000003: nothing errors, the column is
-- simply absent, and a filter on it comes back as a PostgREST 400 that looks
-- like a client bug.
--
-- `create or replace view` cannot be used here -- it refuses to change the
-- column list, and validate_sql.py cannot see it.

drop view foodlog.v_meals;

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
-- Partition by SUBJECT, never by recorded_by -- see the note in the original
-- migration. Every kind of entry shares one sequence: a coffee between two
-- meals genuinely does shorten the gap, and hiding it would misdescribe the
-- day.
window w as (partition by m.subject_id order by m.eaten_at, m.id);

comment on view foodlog.v_meals is
  'Meals, drinks and snacks with the gap to the preceding entry FOR THE SAME '
  'SUBJECT, regardless of which member recorded either one and regardless of '
  'kind. minutes_since_previous_meal is null for the subject''s first entry -- '
  'render that as "--", not as zero.';

grant select on foodlog.v_meals to authenticated;

-- ---------------------------------------------------------------------------
-- v_meal_templates: what this subject actually eats
-- ---------------------------------------------------------------------------

-- Most people cycle through the same twenty meals, so the largest single
-- reduction in logging effort is re-logging one that has been entered before.
--
-- Meals are grouped by their sorted set of ingredient ids. That is the closest
-- thing to an identity a meal has here: the same porridge logged on ten
-- mornings has ten rows, ten timestamps and one signature. Grouping on the
-- display name instead would split "Porridge" from "porridge"; grouping on
-- normalized_name would be equivalent but slower, since the ids are already
-- canonical.
create view foodlog.v_meal_templates
with (security_invoker = true)
as
select
  m.subject_id,
  m.kind,
  array_agg(distinct mi.ingredient_id) as ingredient_ids,
  count(*)                             as times_logged,
  max(m.eaten_at)                      as last_eaten_at
from foodlog.meals m
join foodlog.meal_ingredients mi on mi.meal_id = m.id
-- A window rather than all history: what someone ate last spring is not a
-- useful suggestion, and an unbounded scan gets slower every month.
where m.eaten_at > now() - interval '90 days'
group by m.subject_id, m.kind, m.id
having count(mi.ingredient_id) > 0;

comment on view foodlog.v_meal_templates is
  'One row per logged meal in the last 90 days with its ingredient id set. '
  'Callers aggregate by ingredient_ids to get frequencies -- Postgres cannot '
  'group by an aggregate in one pass, and doing it in the app keeps the view '
  'honest about being raw material rather than a ranking.';

grant select on foodlog.v_meal_templates to authenticated;

-- ---------------------------------------------------------------------------
-- ai_extractions gains a kind
-- ---------------------------------------------------------------------------

-- There are about to be three model-driven paths into the diary -- a photo of a
-- plate, a photo of an ingredients label, and speech -- and they fail in
-- different ways. Without knowing which produced a row, the audit trail cannot
-- answer "is the label reader mis-reading things, or is it the transcription".
create type foodlog.extraction_kind as enum ('meal_photo', 'label_photo', 'voice');

alter table foodlog.ai_extractions
  add column kind foodlog.extraction_kind not null default 'meal_photo';
