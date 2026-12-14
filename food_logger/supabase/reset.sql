-- =============================================================================
-- food_logger -- tear everything down, so apply_all.sql can be run again.
--
-- DESTRUCTIVE. Every meal, episode, subject and photo is deleted. Accounts are
-- deliberately left alone: auth.users lives outside the foodlog schema, so
-- everyone can still sign in afterwards and will be re-provisioned with a fresh
-- subject by the backfill at the end of apply_all.sql.
--
-- Paste into the Supabase SQL Editor, run it, then run apply_all.sql.
-- =============================================================================

-- Cascade takes foodlog.handle_new_user() with it, and therefore the trigger it
-- owns on auth.users.
drop schema if exists foodlog cascade;

-- These live in the `storage` schema, so the drop above does NOT remove them.
-- Left in place they keep granting each user access to their own uid-prefixed
-- folder -- not a cross-user leak, but a stale grant path -- and the old names
-- would collide with `create policy` on the next apply_all run.
--
-- Both generations are listed because a project may be on either: the `_own`
-- names are from the original per-user model, the `_member`/`_editor` names
-- from the subject model.
drop policy if exists meal_photos_select_own on storage.objects;
drop policy if exists meal_photos_insert_own on storage.objects;
drop policy if exists meal_photos_update_own on storage.objects;
drop policy if exists meal_photos_delete_own on storage.objects;

drop policy if exists meal_photos_select_member on storage.objects;
drop policy if exists meal_photos_insert_editor on storage.objects;
drop policy if exists meal_photos_update_editor on storage.objects;
drop policy if exists meal_photos_delete_editor on storage.objects;

notify pgrst, 'reload schema';

-- =============================================================================
-- Photos have to go separately
-- =============================================================================
--
-- `delete from storage.objects` does NOT work and is not merely discouraged:
-- Supabase installs a storage.protect_delete() trigger that raises 42501,
-- "Direct deletion from storage tables is not allowed", precisely so that rows
-- cannot be removed while the underlying blobs stay behind.
--
-- So empty the meal-photos bucket from the dashboard (Storage -> meal-photos ->
-- select all -> delete), or through the Storage API.
--
-- The objects left behind are addressed as {user_id}/... under the old model
-- and {subject_id}/... under the new one, so anything surviving a reset is
-- unreachable by the app either way -- the meals that referenced them are gone.
-- They are wasted bytes, not a correctness problem, and nothing breaks if you
-- skip this.

-- =============================================================================
-- If you use `supabase db push` rather than pasting
-- =============================================================================
--
-- The CLI keys off the version string in each filename and records what it has
-- applied in supabase_migrations.schema_migrations. Check what it thinks:
--
--   select version, name from supabase_migrations.schema_migrations
--   order by version;
--
-- If rows are listed for migrations that no longer exist on disk -- the
-- 20260809* series was replaced by 20260812* -- clear them, or push will
-- believe the schema is already current and apply nothing at all:
--
--   delete from supabase_migrations.schema_migrations
--   where version like '20260809%';
--
-- This is the failure mode worth knowing about, because it is silent: files and
-- database diverge and every query fails as though the schema were never
-- deployed.
