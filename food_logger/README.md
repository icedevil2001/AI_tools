# Food & symptom diary

A mobile web app for logging meals — photograph a plate, let a vision model
break it into ingredients, correct what it got wrong — and for logging symptom
episodes alongside them, so that a pattern between the two has a chance of
showing up later.

Built for someone experiencing brain fog and lightheadedness after eating, who
needs a food diary to bring to a doctor's appointment.

A log belongs to the **subject** — the person it is about — rather than to an
account. Several people can write to one: the person being tracked, family
members logging on their behalf, and a doctor with read-only access that can be
set to expire. Every row records both whose body it describes and who typed it
in.

**This is a diary, not a diagnostic tool.** It records what happened and when.
The time relationships it shows are correlations; it does not interpret them.

## What v1 does

- Photograph a meal; ingredients are extracted by a vision model and shown as
  **editable chips you confirm before anything is saved**
- One-tap drinks (coffee, tea, wine…) and one-tap re-logging of a meal you have
  had before — the two commonest entries, at the lowest cost
- One-tap **“something's starting”** for an episode, which records the time
  immediately and collects the symptoms whenever you are able
- **Photograph the packet, or just name the product** — the camera button works
  out for itself whether it is looking at a plate or a label, and a named
  product is looked up on the web. This is the only way additives, preservatives
  and colourings ever reach the diary
- **Say it out loud** instead of typing; the transcript is always shown so a
  mishearing is visible rather than silently becoming an ingredient
- Add, correct or remove ingredients by hand — a photo is always optional
- Log a symptom episode with start and end times, symptoms and severity 1–10.
  Leave the end open and close it with one tap when it passes
- Share a log: invite family by email to add to it, or a doctor to read it
- See the derived intervals: gap between meals, gap between episodes, episode
  duration, and time from the last meal to symptom onset
- Edit or delete anything afterwards

- Optional reminders at your usual meal times when nothing has been logged, and
  a nudge when an episode is left open
- A 20-second **daily check-in** for sleep, stress, alcohol, caffeine, exercise,
  illness and medications — the things that also cause these symptoms, and
  without which any food pattern found later is confounded by all of them
- Optional **readings at onset** — blood sugar, pulse, blood pressure
- Ingredients are **colour-coded**: orange where there is published research
  worth knowing about, red where this person has eaten it before an episode
  more than once. Tap either for the evidence behind it
- A **pattern review every 14 days**, and only when something new has been
  logged, written by a reasoning model from counts computed in SQL

**Barcode scanning was removed**, having never once decoded a barcode in real
use: iOS Safari has no `BarcodeDetector`, so it fell back to a JS decoder that
needed good focus on a small curved label, and the whole path required https
anyway. Naming the product reaches the same published ingredients list without
the camera, and works when the packet is already in the bin.

Deliberately **not** yet: doctor PDF export, offline sync,
and structured context fields beyond free-text notes. The schema is designed so
each can be added without a destructive migration.

## Where it runs, and why that mattered

`vercel.json` pins the functions to `lhr1` (London) because the Supabase project
is in `eu-west-2` (London). Without that pin Vercel defaults to `iad1` in
Virginia, and every single database query crossed the Atlantic and back.

That was not a marginal cost. A page like `/log` resolves the active subject,
the meal templates, the ingredient history and the check-in state, and the
subject lookup alone used to cost an `auth.getUser()` round trip plus two
queries — ten or more transatlantic hops per navigation, at roughly 80ms each.
The app felt broken rather than slow.

Two other changes came with it: `getActiveSubject`, `getMemberships` and the
profile lookups are wrapped in React's `cache()` so a single render resolves
each once instead of three or four times, and the independent queries on `/log`
are issued together rather than awaited one after another.

If you move the database, move this too. They belong in the same region.

## Stack

Next.js 15 (App Router) + TypeScript + Tailwind, installable as a PWA.
Supabase for Postgres, Auth (email + password) and photo Storage. Vision via
OpenRouter.

## Setup

### 1. Install

```bash
cd food_logger
npm install
cp .env.example .env.local   # then fill it in
```

### 2. Database

The migrations create a dedicated `foodlog` schema, so they will not collide
with anything already in your Supabase project.

**Easiest — no CLI, no database password:** paste
[`supabase/apply_all.sql`](supabase/apply_all.sql) into the SQL Editor at
`https://supabase.com/dashboard/project/<your-project-ref>/sql/new` and run it.
That is every numbered migration concatenated, wrapped in a transaction, plus the
things only needed against a live project: a `notify pgrst, 'reload schema'` so
PostgREST picks up the new schema, and backfills giving every existing account a
profile, a subject and an owner membership.

`apply_all.sql` is generated — after changing anything under `migrations/`, run
`python3 supabase/build_apply_all.py` rather than editing it by hand.

**Re-running against a database that already has the schema** will fail on
`create schema`, deliberately. Run [`supabase/reset.sql`](supabase/reset.sql)
first; it drops the schema and the storage policies that survive that (they live
in the `storage` schema, so `drop schema foodlog cascade` leaves them behind).
Accounts survive. Photo objects have to be cleared separately from the dashboard
— Supabase blocks `delete from storage.objects` with a trigger, deliberately, so
that rows cannot be removed while the underlying files stay behind.

**If more than one person is logging, there is one manual step** after the
backfill, and it is easy to skip: the backfill gives *every* account its own
subject, so a household ends up with two separate timelines — the exact problem
the subject model exists to solve. `apply_all.sql` ends with the queries to
merge them; run them once, by eye.

**Or with the CLI:**

```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

Either way, then go to **Settings → API → Exposed schemas** in the dashboard
and add `foodlog`. PostgREST will not serve the tables until you do, and the
symptom is an unhelpful 404 on every query that looks exactly like the
migration having failed.

### 3. Environment

| Variable | Notes |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Anon key — safe in the browser, RLS constrains it |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server only.** Bypasses RLS |
| `OPENROUTER_API_KEY` | **Server only** |
| `OPENROUTER_VISION_MODEL` | Defaults to `openai/gpt-5.6-luna` |
| `OPENROUTER_AUDIO_MODEL` | Voice logging. Must accept audio input — the vision model usually does not |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Web Push. Safe in the browser; it has to be |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | **Server only.** `npx web-push generate-vapid-keys` |
| `VAPID_SUBJECT` | A `mailto:` the push service can contact |
| `CRON_SECRET` | **Server only.** Bearer token guarding the reminder cron |

### How the analysis divides the work

`/api/cron/analysis` computes every number in Postgres and TypeScript, then
hands those numbers to the model. The model narrates them, proposes what would
distinguish one explanation from another, and may search the web to look up what
an unfamiliar additive is. It never counts anything itself.

That split is the whole design. A language model asked to count occurrences
returns a fluent number that is wrong, and on this screen a wrong number is
indistinguishable from a real one to the clinician reading it.

Two gates keep it cheap and honest, both in `lib/analysis/dataset.ts`: at least
10 meals and 2 episodes before any report is produced, and at least 14 days plus
a genuinely new entry before another one runs. Newest-entry is compared rather
than a row count, because an equal number of additions and deletions leaves the
count unchanged while the diary has changed completely.

Note that web search and JSON mode are mutually exclusive on OpenAI's provider
("Web Search cannot be used with JSON mode", HTTP 400), so the search-backed
paths ask for JSON in the prompt only and recover it with `extractJsonObject`.

### Reminders and the Vercel plan

`vercel.json` schedules the reminder job **once a day (19:00 UTC)**, because a
Hobby account rejects anything more frequent — a deploy carrying
`*/15 * * * *` fails outright with "Hobby accounts are limited to daily cron
jobs".

Once a day is enough to catch a forgotten evening meal and an episode left
open, but it is not what the feature wants: `/api/cron/reminders` decides what
is due by looking at a 15-minute window around each of the subject's
`reminder_times`, so a single daily run can only ever match whichever reminder
time falls near 19:00 UTC.

Two ways to get the intended cadence without upgrading:

- **Call it from anywhere else on a schedule.** It is an ordinary authenticated
  GET, so a GitHub Actions workflow (or any free cron service) can hit it every
  15 minutes:

  ```
  curl -H "Authorization: Bearer $CRON_SECRET" https://<your-deployment>/api/cron/reminders
  ```

- **Upgrade to Pro**, and restore `*/15 * * * *` in `vercel.json`.

Never prefix the bottom three with `NEXT_PUBLIC_` — that inlines them into the
browser bundle.

> The default model slug was not verifiable from the machine this was written
> on. If photo analysis returns a 404, that slug is wrong: check
> <https://openrouter.ai/models> and set `OPENROUTER_VISION_MODEL`. No code
> change is needed. `verifyModelSlug()` in `lib/openrouter.ts` checks this and
> produces an error naming the variable.

### 4. Run

```bash
npm run dev
```

## Verifying it works

```bash
npm run test        # ingredient normalization
npm run typecheck
npm run build
```

SQL structure, without needing a database — catches an unbalanced transaction,
a table shipped without RLS, or a view missing `security_invoker`:

```bash
python3 supabase/tests/validate_sql.py
```

Timing views, against a database with the migrations applied (or paste the file
into the SQL Editor):

```bash
psql "$DATABASE_URL" -f supabase/tests/timing_views.sql
psql "$DATABASE_URL" -f supabase/tests/entry_kinds.sql
psql "$DATABASE_URL" -f supabase/tests/context_and_vitals.sql
```

`context_and_vitals.sql` covers the vitals being reachable *through* `v_episodes`
(the same rebuild trap), blood pressure being refused as half a pair, one context
row per day with the upsert correcting rather than duplicating it, and a partial
check-in not blanking fields it did not set.

`entry_kinds.sql` covers drinks sharing one gap sequence with meals, that the
`kind` column is reachable *through* `v_meals` (a migration that adds a column
without rebuilding the view passes everything else), and that the same meal
logged twice collapses to one re-log suggestion.

`timing_views.sql` asserts the intervals, then edits a meal time and re-asserts that
the derived values moved on their own — which is the entire reason they are
views rather than stored columns. It also checks that a meal logged by one
contributor and a meal logged by another land in the *same* gap sequence, that
`recorded_by` survives an edit, that one subject's meals never leak into
another's intervals, that the membership helpers are `security definer`, and
that both views carry `security_invoker` — then rolls everything back.

**Test access manually with two accounts.** An app with RLS misconfigured
behaves identically to a correct one until a second person uses it, so this is
the check that cannot be skipped. Three cases, and the second is the one that
regressed most easily during development:

1. **A stranger sees nothing.** Sign in as an account with no membership of a
   subject, and try to read one of its meals by id. It should return nothing.
2. **A contributor sees everything, and the gaps span both of them.** Invite a
   second account to a subject, log meals from each, and check the history
   screen shows one interleaved timeline whose intervals run across both. Two
   separate sequences means the views regressed to partitioning by author.
3. **A viewer can read and cannot write.** Invite an account as view-only and
   confirm the log renders but every save is refused with a sentence rather
   than a Postgres error.

**Test on a real phone, ideally an iPhone**, not just desktop devtools — HEIC
photos, the camera capture path, barcode scanning, audio recording and push
notifications all behave differently there, and mostly worse.

**Reminders on iPhone only work once the app is on the Home Screen** (iOS 16.4+
requirement, not a choice of ours). In ordinary Safari the Push API is absent
entirely; the toggle detects this and explains it rather than failing silently.
Barcode scanning has the same shape of problem — Safari has no `BarcodeDetector`,
so a JS decoder is lazily loaded instead, and it only downloads for people who
actually scan.

## Troubleshooting first run

**"Your project's URL and Key are required to create a Supabase client!"**
An environment variable is missing or blank. Newer builds replace this with a
message naming the variable; if you still see the Supabase wording, the code is
out of date. Check which values are actually set — this prints names and
lengths, never values:

```bash
grep -v '^#' .env.local | grep -v '^$' | \
  awk -F= '{ v=substr($0, index($0,"=")+1); printf "%-32s %s\n", $1, (length(v)==0 ? "EMPTY" : "set (" length(v) " chars)") }'
```

Copying `.env.example` gives you every key with an *empty* value, which fails
exactly like a missing one. Note also that `.env.local` must sit in
`food_logger/` beside `package.json` — Next.js does not look in the repository
root — and that Next reads environment variables only at startup, so restart
the dev server after editing it.

**404 on every query, though sign-in works.** `foodlog` is not in **Settings →
API → Exposed schemas**, or the migrations have not been applied.

**`next: command not found`.** `npm install` has not run in this directory.

## How it is put together

```
app/
  log/            capture -> analyze -> review -> save
  episode/        symptom entry, ongoing-episode state
  history/        timeline, plus edit routes for meals and episodes
  api/analyze-photo/   server-only OpenRouter call
lib/
  ingredients/    normalize.ts + upsert.ts
  supabase/       browser and server clients, types
  image.ts        HEIC handling, resize to max edge 1024
  openrouter.ts   vision client, zod-validated response
supabase/
  migrations/     schema, RLS, timing views, storage
  tests/          timing_views.sql
```

### Three decisions worth knowing about

**Ingredients are canonicalized, never stored as free text.** Everything passes
through `normalizeIngredient` in `lib/ingredients/normalize.ts` and resolves to
a row in `foodlog.ingredients` keyed on `normalized_name`. If "chicken",
"Chicken" and "grilled chicken breast" were stored as three strings, no future
analysis could ever correlate them. The normalizer errs toward *under*-merging:
"sweet potato" stays distinct from "potato", because two rows that should have
been one is a nuisance, while one row that should have been two is an
unrecoverable loss of signal.

**Timing is derived, never stored.** `foodlog.v_meals` and `foodlog.v_episodes`
compute every interval from the underlying timestamps. Storing them as columns
would mean that correcting a meal time — which happens constantly, because
people log late — silently invalidates every gap downstream of it.

**Episodes are not linked to meals.** He usually will not know which meal caused
an episode, and picking one at log time would record a guess as though it were
an observation. `minutes_since_last_meal` expresses the time relationship
without asserting the causal one.

## Deploying

Vercel: point it at the `food_logger` directory, add the environment variables,
deploy.

### Adding an account

There is no self-serve sign-up page. Create the account directly in
**Authentication → Users** in the Supabase dashboard — set the email, a
password, and confirm the email — then sign in at `/login` with those
credentials.
