-- Push notification subscriptions and reminder times.
--
-- Adherence is data quality here. An unlogged snack is undetectable from inside
-- the data -- it silently stretches the gap after it and there is nothing to
-- flag that it happened -- so anything that raises the chance of a meal being
-- recorded at all is worth more than another analysis feature.

create table foodlog.push_subscriptions (
  -- The endpoint URL is the browser's own identifier for the subscription and
  -- is unique per device per site, which makes it the natural key. Using a
  -- generated id instead would let the same device accumulate a row per visit
  -- and receive every reminder several times.
  endpoint    text primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  subject_id  uuid not null references foodlog.subjects (id) on delete cascade,
  p256dh      text not null,
  auth        text not null,
  -- Set when a send fails permanently. Kept rather than deleted so a device
  -- that disappears does not silently look like one that never subscribed.
  failed_at   timestamptz,
  created_at  timestamptz not null default now()
);

create index push_subscriptions_subject_idx
  on foodlog.push_subscriptions (subject_id)
  where failed_at is null;

comment on table foodlog.push_subscriptions is
  'One row per browser that agreed to reminders, scoped to the subject it was '
  'logging for at the time. A person who cares for two subjects and wants '
  'reminders for both subscribes twice from the same device -- the endpoint is '
  'the same, so the later subscription replaces the earlier one.';

comment on column foodlog.push_subscriptions.p256dh is
  'Web Push encryption key from the browser. Not a secret of ours, but it is '
  'per-device, so the table is readable only by the account that owns it.';

-- ---------------------------------------------------------------------------
-- when to prompt
-- ---------------------------------------------------------------------------

alter table foodlog.subjects
  add column reminder_times time[] not null default array['08:30', '13:00', '19:00']::time[];

comment on column foodlog.subjects.reminder_times is
  'Local times, in the SUBJECT''s timezone, at which to ask whether a meal was '
  'eaten. Stored as time rather than timestamptz on purpose: "around half past '
  'eight in the morning" is a wall-clock intention that should survive a '
  'daylight saving change, not a fixed instant that drifts an hour twice a '
  'year.';

-- ---------------------------------------------------------------------------
-- access
-- ---------------------------------------------------------------------------

alter table foodlog.push_subscriptions enable row level security;

grant select, insert, update, delete on foodlog.push_subscriptions to authenticated;

-- Scoped to the owning account rather than to subject membership: a push
-- subscription is a handle on someone's personal device, and the other
-- contributors to a shared log have no business reading or revoking it.
create policy push_subscriptions_select_own on foodlog.push_subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy push_subscriptions_insert_own on foodlog.push_subscriptions
  for insert to authenticated
  with check (user_id = (select auth.uid()) and foodlog.is_member_of(subject_id));

create policy push_subscriptions_update_own on foodlog.push_subscriptions
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and foodlog.is_member_of(subject_id));

create policy push_subscriptions_delete_own on foodlog.push_subscriptions
  for delete to authenticated
  using (user_id = (select auth.uid()));
