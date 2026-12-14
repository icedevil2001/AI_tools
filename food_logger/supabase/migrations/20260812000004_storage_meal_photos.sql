-- Private storage bucket for meal photos.
--
-- Paths are {subject_id}/{meal_id}.jpg. The first path segment names the person
-- the photo is ABOUT, not the device it came from, so a photo one family member
-- takes is readable by everyone else logging for that subject. Photos are read
-- through short-lived signed URLs generated server-side -- the bucket is never
-- public, because a public bucket makes every meal photo permanently reachable
-- by anyone who learns or guesses the object path.

insert into storage.buckets (id, name, public)
values ('meal-photos', 'meal-photos', false)
on conflict (id) do nothing;

-- storage.foldername(name) splits the object path on '/', so [1] is the leading
-- {subject_id} segment.
--
-- Note what is deliberately NOT written here:
--
--   and foodlog.is_member_of(((storage.foldername(name))[1])::uuid)
--
-- Postgres does not guarantee left-to-right evaluation of AND, so the planner
-- is free to run that cast before the bucket_id test. A single object anywhere
-- in storage whose first path segment is not a uuid -- 'public/logo.png' --
-- would then raise 22P02 and fail every storage query, for every user,
-- permanently. The uncorrelated `in` below compares text to text and cannot
-- throw.
--
-- The asymmetry between the four policies is the point: reads resolve through
-- readable_subjects() so a viewer (the doctor) can see photos, while all three
-- write verbs resolve through writable_subjects() so a viewer cannot upload,
-- overwrite or delete one.

create policy meal_photos_select_member on storage.objects
  for select to authenticated
  using (
    bucket_id = 'meal-photos'
    and (storage.foldername(name))[1] in (
      select s.subject_id::text from foodlog.readable_subjects() s
    )
  );

create policy meal_photos_insert_editor on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'meal-photos'
    and (storage.foldername(name))[1] in (
      select s.subject_id::text from foodlog.writable_subjects() s
    )
  );

create policy meal_photos_update_editor on storage.objects
  for update to authenticated
  using (
    bucket_id = 'meal-photos'
    and (storage.foldername(name))[1] in (
      select s.subject_id::text from foodlog.writable_subjects() s
    )
  )
  with check (
    bucket_id = 'meal-photos'
    and (storage.foldername(name))[1] in (
      select s.subject_id::text from foodlog.writable_subjects() s
    )
  );

create policy meal_photos_delete_editor on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'meal-photos'
    and (storage.foldername(name))[1] in (
      select s.subject_id::text from foodlog.writable_subjects() s
    )
  );
