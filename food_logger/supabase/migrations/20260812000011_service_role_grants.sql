-- Give the service role access to the schema it has been failing to write to.
--
-- The original schema migration granted usage to `anon, authenticated` and
-- stopped there. That looks complete, because those are the two roles RLS talks
-- about -- but the service role is a third, and it needs ordinary SQL grants
-- like anyone else. Bypassing RLS is not the same as having permission: RLS
-- decides which ROWS a role may see, GRANT decides whether it may touch the
-- table at all, and the service role had been failing the second test.
--
-- Every server-side write in the app went through that client, and every one of
-- them is wrapped in a try/catch that logs and continues -- deliberately, so
-- that a failed audit row could never cost someone their meal. The result was
-- that all of them failed silently from the very first deployment:
--
--   * ai_extractions -- the audit trail of what each model actually returned,
--     kept so a better model can be re-run over old photos and so a bad
--     extraction can be investigated. Empty.
--   * barcode_products -- the shared scan cache. Every scan re-fetched from
--     Open Food Facts.
--   * push_subscriptions, read by the reminder cron. It reported zero
--     subscriptions whether or not any existed.
--   * analysis_runs, and the whole fortnightly analysis, which found zero
--     subjects to analyse.
--
-- The lesson worth keeping: `permission denied for schema` never reached a
-- user, because every caller treated its own failure as unimportant. Swallowing
-- an error is right when the work is genuinely secondary; it also means nothing
-- will ever tell you it is broken.

grant usage on schema foodlog to service_role;

grant select, insert, update, delete
  on all tables in schema foodlog
  to service_role;

-- Views are covered by `all tables` above, but spelled out because the
-- analysis reads them and a future reader should not have to know that.
grant select on foodlog.v_meals, foodlog.v_episodes, foodlog.v_meal_templates,
  foodlog.v_ingredient_history
  to service_role;

grant usage, select on all sequences in schema foodlog to service_role;

grant execute on all functions in schema foodlog to service_role;

-- So a table added by a later migration does not silently repeat this.
alter default privileges in schema foodlog
  grant select, insert, update, delete on tables to service_role;

alter default privileges in schema foodlog
  grant execute on functions to service_role;
