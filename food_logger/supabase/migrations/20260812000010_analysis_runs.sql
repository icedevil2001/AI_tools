-- Periodic pattern analysis, and its audit trail.
--
-- Every run is stored: what was analysed, how much data existed at the time,
-- which model produced it, and what it said. Three reasons that matters more
-- than it might for an ordinary feature.
--
-- First, this is the surface where the app comes closest to sounding like a
-- diagnosis, so its output has to be inspectable after the fact rather than
-- rendered once and forgotten.
--
-- Second, conclusions will change as the diary fills up -- an ingredient that
-- looks damning after three weeks routinely stops looking that way after three
-- months -- and seeing an earlier run next to a later one is the honest way to
-- show that, rather than silently replacing yesterday's answer.
--
-- Third, the run history is what makes "only analyse when there is new data"
-- possible: without a record of what was covered last time, every scheduled
-- invocation would spend money re-analysing an unchanged diary.

create table foodlog.analysis_runs (
  id                 uuid primary key default gen_random_uuid(),
  subject_id         uuid        not null references foodlog.subjects (id) on delete cascade,
  /** Null when the scheduler started it rather than a person. */
  requested_by       uuid        references auth.users (id) on delete set null,
  model              text        not null,
  /**
   * The newest entry that existed when this ran. The next run compares against
   * it to decide whether anything has actually changed -- a count would be
   * fooled by an equal number of deletions and additions.
   */
  latest_entry_at    timestamptz,
  meals_considered   int         not null default 0,
  episodes_considered int        not null default 0,
  days_covered       int         not null default 0,
  /** Plain-English narrative, shown as the body of the report. */
  summary            text        not null,
  /** Structured findings: candidates, ruled out, confounders, questions. */
  findings           jsonb       not null default '{}'::jsonb,
  /** Pages the model consulted, if it searched. */
  sources            text[]      not null default '{}',
  created_at         timestamptz not null default now()
);

create index analysis_runs_subject_idx
  on foodlog.analysis_runs (subject_id, created_at desc);

comment on table foodlog.analysis_runs is
  'One row per completed analysis. Runs are never overwritten -- an earlier '
  'conclusion is evidence about how the picture changed, not stale data to be '
  'replaced.';

comment on column foodlog.analysis_runs.findings is
  'Structured output. The counts inside were computed in SQL and handed TO the '
  'model, never produced BY it: a language model asked to count occurrences '
  'will return a fluent number that is wrong, and here that number would be '
  'read as medical evidence.';

-- ---------------------------------------------------------------------------
-- access
-- ---------------------------------------------------------------------------

alter table foodlog.analysis_runs enable row level security;

grant select on foodlog.analysis_runs to authenticated;

-- Readable by anyone who can see the log it describes, including a viewer:
-- handing the doctor read access is the whole point of that role, and the
-- analysis is the part they would most want.
create policy analysis_runs_select_member on foodlog.analysis_runs
  for select to authenticated
  using (foodlog.is_member_of(subject_id));

-- No insert, update or delete policy. Rows are written server-side with the
-- service role, by the scheduled job or by an explicit "run now". A client that
-- could forge an analysis row could put words into the report a clinician
-- reads, which is the one thing in this schema that must not be forgeable.
