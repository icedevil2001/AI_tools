-- Food logger + symptom tracker: core schema.
--
-- Everything lives in a dedicated `foodlog` schema so it cannot collide with
-- anything already present in the Supabase project.
--
-- The organising idea is that a SUBJECT -- the person whose body the log
-- describes -- is not a USER. The person having the episodes may not be the
-- person with the phone, and in practice a household logs together: one person
-- photographs lunch, another records the episode that follows. Every row
-- therefore carries both `subject_id` (whose body) and `recorded_by` (who typed
-- it). Conflating the two is what makes a family diary impossible, and it is
-- the reason this schema does not simply hang everything off auth.users.

create schema if not exists foodlog;

-- Supabase exposes schemas to PostgREST via the API settings; grant usage so the
-- anon/authenticated roles can reach these objects. RLS below is what actually
-- restricts access -- these grants only make the schema visible.
grant usage on schema foodlog to anon, authenticated;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------

create table foodlog.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text,
  timezone    text        not null default 'UTC',
  created_at  timestamptz not null default now()
);

comment on column foodlog.profiles.email is
  'Copied from auth.users on sign-up. Duplicated deliberately: auth.users is '
  'not readable from the client, so without this a shared subject''s member '
  'list could show only opaque uuids -- and "revoke access" is not a decision '
  'anyone can make against a uuid.';

comment on column foodlog.profiles.timezone is
  'IANA timezone name for this ACCOUNT, reported by the browser and used to '
  'render timestamps for this viewer. It is a display preference, not the '
  'subject''s zone -- see foodlog.subjects.timezone, which is what day '
  'boundaries must be computed against.';

-- ---------------------------------------------------------------------------
-- subjects: the person the log is about
-- ---------------------------------------------------------------------------

create table foodlog.subjects (
  id            uuid primary key default gen_random_uuid(),
  display_name  text        not null,
  timezone      text        not null default 'UTC',
  created_by    uuid        references auth.users (id) on delete set null,
  created_at    timestamptz not null default now()
);

alter table foodlog.subjects
  add constraint subjects_display_name_not_blank
  check (length(btrim(display_name)) > 0);

comment on column foodlog.subjects.timezone is
  'The subject''s home timezone. This governs how the shared timeline reads. '
  'Using a contributor''s own zone instead would mean two people in different '
  'places disagree about which day a late-evening meal happened on, and every '
  'daily statistic downstream inherits that disagreement.';

-- ---------------------------------------------------------------------------
-- subject_members: who may act on a subject, and how
-- ---------------------------------------------------------------------------

-- owner       -- the patient or their carer. Manages members and the subject.
-- contributor -- family. Logs and edits, cannot invite or remove anyone.
-- viewer      -- the doctor. Reads everything, writes nothing.
create type foodlog.subject_role as enum ('owner', 'contributor', 'viewer');

create table foodlog.subject_members (
  subject_id  uuid not null references foodlog.subjects (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        foodlog.subject_role not null default 'contributor',
  expires_at  timestamptz,
  invited_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (subject_id, user_id)
);

-- Every access check starts from "which subjects does this user belong to", so
-- the leading column here is user_id. The primary key covers the other
-- direction.
create index subject_members_user_idx on foodlog.subject_members (user_id);

-- expires_at is how a share revokes itself on a timer as well as by hand -- the
-- intended use is handing a doctor read access for the length of an
-- investigation. An owner with an expiry could lock every remaining member out
-- of a subject on a date nobody remembers setting, so owners are excluded.
alter table foodlog.subject_members
  add constraint subject_members_owner_never_expires
  check (role <> 'owner' or expires_at is null);

comment on column foodlog.subject_members.expires_at is
  'Null means the membership does not expire. A past value is treated exactly '
  'like no membership at all by every access check.';

-- ---------------------------------------------------------------------------
-- subject_invitations: access granted before the invitee has an account
-- ---------------------------------------------------------------------------

-- Without this table the only way to add someone is to wait for them to sign
-- up first, and a brand-new account has no way to know which subject it was
-- meant to join -- so it creates its own, and the new member logs weeks of
-- meals into a timeline nobody reads. See foodlog.handle_new_user below.
create table foodlog.subject_invitations (
  id           uuid primary key default gen_random_uuid(),
  subject_id   uuid not null references foodlog.subjects (id) on delete cascade,
  email        text not null,
  role         foodlog.subject_role not null default 'contributor',
  expires_at   timestamptz,
  invited_by   uuid references auth.users (id) on delete set null,
  accepted_at  timestamptz,
  accepted_by  uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now()
);

-- One outstanding invitation per address per subject. Re-inviting updates the
-- pending row rather than queueing a second one; accepted rows are kept as a
-- record of when access was granted.
create unique index subject_invitations_pending_idx
  on foodlog.subject_invitations (subject_id, lower(email))
  where accepted_at is null;

-- ---------------------------------------------------------------------------
-- meals
-- ---------------------------------------------------------------------------

create table foodlog.meals (
  id            uuid primary key default gen_random_uuid(),
  subject_id    uuid        not null references foodlog.subjects (id) on delete cascade,
  recorded_by   uuid        references auth.users (id) on delete set null,
  eaten_at      timestamptz not null,
  photo_path    text,
  portion_size  text,
  notes         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Supports the window function in foodlog.v_meals and the lateral join in
-- foodlog.v_episodes, both of which order by (subject_id, eaten_at).
create index meals_subject_eaten_at_idx on foodlog.meals (subject_id, eaten_at desc);

comment on column foodlog.meals.subject_id is
  'Whose body this meal went into. Every derived interval is computed along '
  'this axis, never along recorded_by.';

-- The nullable FK with `on delete set null` is deliberate and is NOT an
-- oversight to be tidied up into a cascade. Under the earlier one-user model
-- the owning column cascaded, which was right: deleting an account deleted its
-- own data. Here, cascading would mean deleting a family member's account
-- silently erases every meal they ever recorded FOR THE PATIENT. The cascade
-- that matters now hangs off subject_id.
comment on column foodlog.meals.recorded_by is
  'Who typed it in -- attribution, never authorization. Null means the row was '
  'written by a backfill, or by an account that has since been deleted.';

comment on column foodlog.meals.photo_path is
  'Storage object path within the private meal-photos bucket, formatted '
  '{subject_id}/{meal_id}.jpg. The prefix is the SUBJECT, not the uploader, so '
  'a photo taken by one family member is readable by the others. Null for '
  'manually entered meals -- a photo is always optional.';

-- ---------------------------------------------------------------------------
-- ingredients: the canonical dictionary
-- ---------------------------------------------------------------------------

-- This table is the reason any future trend analysis can work. Both the AI
-- extraction path and the manual entry path resolve free text to a row here via
-- normalized_name, so "Chicken", "chicken" and "chicken breast" converge on one
-- id instead of fragmenting into three uncorrelatable strings.
create table foodlog.ingredients (
  id               uuid primary key default gen_random_uuid(),
  name             text not null,
  normalized_name  text not null unique,
  category         text,
  created_at       timestamptz not null default now()
);

comment on column foodlog.ingredients.name is
  'Human-readable display form, taken from whichever spelling was seen first.';
comment on column foodlog.ingredients.normalized_name is
  'Canonical key produced by lib/ingredients/normalize.ts. The unique '
  'constraint is what makes the upsert idempotent -- do not drop it.';

-- The dictionary is deliberately global rather than per-subject: it holds no
-- personal data, only food names, and sharing it means a second household
-- benefits from vocabulary already seen. Access is handled in the RLS
-- migration.

-- ---------------------------------------------------------------------------
-- meal_ingredients
-- ---------------------------------------------------------------------------

create type foodlog.ingredient_source as enum ('ai', 'manual');

create table foodlog.meal_ingredients (
  meal_id        uuid not null references foodlog.meals (id) on delete cascade,
  ingredient_id  uuid not null references foodlog.ingredients (id) on delete restrict,
  source         foodlog.ingredient_source not null,
  confidence     numeric(3, 2),
  quantity_note  text,
  created_at     timestamptz not null default now(),
  primary key (meal_id, ingredient_id)
);

create index meal_ingredients_ingredient_idx
  on foodlog.meal_ingredients (ingredient_id);

alter table foodlog.meal_ingredients
  add constraint meal_ingredients_confidence_range
  check (confidence is null or (confidence >= 0 and confidence <= 1));

-- Confidence is only meaningful for model output. A manually entered ingredient
-- is a statement of fact by the person who ate it, so storing a number there
-- would imply a doubt that does not exist.
alter table foodlog.meal_ingredients
  add constraint meal_ingredients_confidence_ai_only
  check (source = 'ai' or confidence is null);

-- ---------------------------------------------------------------------------
-- episodes
-- ---------------------------------------------------------------------------

create table foodlog.episodes (
  id           uuid primary key default gen_random_uuid(),
  subject_id   uuid        not null references foodlog.subjects (id) on delete cascade,
  recorded_by  uuid        references auth.users (id) on delete set null,
  started_at   timestamptz not null,
  ended_at     timestamptz,
  symptoms     text[]      not null default '{}',
  severity     smallint,
  notes        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index episodes_subject_started_at_idx
  on foodlog.episodes (subject_id, started_at desc);

alter table foodlog.episodes
  add constraint episodes_severity_range
  check (severity is null or (severity between 1 and 10));

alter table foodlog.episodes
  add constraint episodes_ends_after_start
  check (ended_at is null or ended_at >= started_at);

comment on column foodlog.episodes.ended_at is
  'Null means the episode is still ongoing. This lets the episode be logged '
  'while it is happening rather than reconstructed from memory afterwards.';

comment on column foodlog.episodes.recorded_by is
  'Who reported it. "He said he felt foggy" and "his wife noticed he seemed '
  'foggy" are different observations about the same event, and the difference '
  'matters to a clinician reading the record.';

-- Episodes are intentionally NOT linked to a meal. The person having the
-- episode usually does not know which meal caused it, and making them pick one
-- at log time would bake a guess into the data as though it were an
-- observation. Which meal correlates is an analysis-time question, answered by
-- time window in foodlog.v_episodes.

-- ---------------------------------------------------------------------------
-- ai_extractions: audit of raw model output
-- ---------------------------------------------------------------------------

create table foodlog.ai_extractions (
  id          uuid primary key default gen_random_uuid(),
  meal_id     uuid not null references foodlog.meals (id) on delete cascade,
  model       text not null,
  raw         jsonb not null,
  created_at  timestamptz not null default now()
);

create index ai_extractions_meal_idx on foodlog.ai_extractions (meal_id);

comment on table foodlog.ai_extractions is
  'Unedited model responses, kept so a better model can be re-run over old '
  'photos later and so bad extractions can be debugged -- without needing to '
  're-photograph anything. Written server-side with the service-role key; see '
  'saveMeal in app/log/actions.ts.';

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------

create or replace function foodlog.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger meals_set_updated_at
  before update on foodlog.meals
  for each row execute function foodlog.set_updated_at();

create trigger episodes_set_updated_at
  before update on foodlog.episodes
  for each row execute function foodlog.set_updated_at();

-- ---------------------------------------------------------------------------
-- attribution is immutable
-- ---------------------------------------------------------------------------

-- The insert policy pins recorded_by to the caller. Nothing should be able to
-- rewrite it afterwards: an attribution column that can be edited records
-- nothing, and this one is meant to be evidence.
create or replace function foodlog.freeze_recorded_by()
returns trigger
language plpgsql
as $$
begin
  new.recorded_by := old.recorded_by;
  return new;
end;
$$;

create trigger meals_freeze_recorded_by
  before update on foodlog.meals
  for each row execute function foodlog.freeze_recorded_by();

create trigger episodes_freeze_recorded_by
  before update on foodlog.episodes
  for each row execute function foodlog.freeze_recorded_by();

-- ---------------------------------------------------------------------------
-- creating a subject
-- ---------------------------------------------------------------------------

-- Creating a subject and creating its first owner membership must happen
-- together or not at all. There is deliberately no insert policy on
-- foodlog.subjects (see the RLS migration): any policy permissive enough to let
-- a client insert its own bootstrap membership row is a policy that lets anyone
-- join any subject. Doing both inside one security definer call is what closes
-- that gap.
create or replace function foodlog.create_subject(
  p_display_name text,
  p_timezone     text default 'UTC'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_id   uuid;
begin
  if v_user is null then
    raise exception 'not signed in';
  end if;

  insert into foodlog.subjects (display_name, timezone, created_by)
  values (btrim(p_display_name), p_timezone, v_user)
  returning id into v_id;

  insert into foodlog.subject_members (subject_id, user_id, role)
  values (v_id, v_user, 'owner');

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- inviting someone to a subject
-- ---------------------------------------------------------------------------

create or replace function foodlog.invite_member(
  p_subject    uuid,
  p_email      text,
  p_role       foodlog.subject_role default 'contributor',
  p_expires_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_target uuid;
begin
  -- Checked explicitly because this function is security definer and therefore
  -- bypasses the RLS that would otherwise have stopped it.
  if not foodlog.is_owner_of(p_subject) then
    raise exception 'only an owner may invite to this subject';
  end if;

  if p_role = 'owner' and p_expires_at is not null then
    raise exception 'an owner invitation cannot expire';
  end if;

  select u.id into v_target
  from auth.users u
  where lower(u.email) = lower(btrim(p_email));

  if v_target is not null then
    insert into foodlog.subject_members (subject_id, user_id, role, expires_at, invited_by)
    values (p_subject, v_target, p_role, p_expires_at, v_user)
    on conflict (subject_id, user_id)
      do update set role = excluded.role, expires_at = excluded.expires_at;
  else
    insert into foodlog.subject_invitations (subject_id, email, role, expires_at, invited_by)
    values (p_subject, lower(btrim(p_email)), p_role, p_expires_at, v_user)
    on conflict (subject_id, lower(email)) where accepted_at is null
      do update set role = excluded.role, expires_at = excluded.expires_at;
  end if;
end;
$$;

-- Both branches return the same nothing on purpose. Reporting "added" versus
-- "invited" would turn this into an oracle for whether a given email address
-- has an account on this deployment.

-- ---------------------------------------------------------------------------
-- account provisioning
-- ---------------------------------------------------------------------------

-- Without this, the first sign-in produces an auth.users row with no
-- corresponding profile, and every subsequent query joining profiles returns
-- nothing for a user who looks signed in.
--
-- The subject half is more subtle. Giving every new account a fresh subject
-- seems obvious and is wrong: an invited family member would land on their own
-- empty timeline instead of the patient's, and log for weeks into a diary
-- nobody opens. Claiming a pending invitation must therefore come FIRST, and a
-- new subject is created only when nothing was claimed.
create or replace function foodlog.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claimed int;
  v_subject uuid;
begin
  insert into foodlog.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do update set email = excluded.email;

  with claimed as (
    update foodlog.subject_invitations i
    set accepted_at = now(),
        accepted_by = new.id
    where lower(i.email) = lower(new.email)
      and i.accepted_at is null
    returning i.subject_id, i.role, i.expires_at, i.invited_by
  )
  insert into foodlog.subject_members (subject_id, user_id, role, expires_at, invited_by)
  select c.subject_id, new.id, c.role, c.expires_at, c.invited_by
  from claimed c
  on conflict (subject_id, user_id) do nothing;

  get diagnostics v_claimed = row_count;

  -- Only someone who arrived uninvited is logging for themselves.
  if v_claimed = 0 then
    insert into foodlog.subjects (display_name, created_by)
    values (
      coalesce(nullif(btrim(new.raw_user_meta_data ->> 'subject_name'), ''), 'My log'),
      new.id
    )
    returning id into v_subject;

    insert into foodlog.subject_members (subject_id, user_id, role)
    values (v_subject, new.id, 'owner');
  end if;

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function foodlog.handle_new_user();
