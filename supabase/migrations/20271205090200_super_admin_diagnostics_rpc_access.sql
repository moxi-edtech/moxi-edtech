BEGIN;
-- Existing cross-tenant RPCs have no role checks. Keep access behind the
-- authenticated server endpoint; never grant global diagnostics to all users.
REVOKE EXECUTE ON FUNCTION public.get_outbox_status_summary() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_recent_cron_runs(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_outbox_status_summary() TO service_role;
GRANT EXECUTE ON FUNCTION public.get_recent_cron_runs(integer) TO service_role;
COMMIT;
