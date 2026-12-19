-- Forward-only non-unique partial index to eliminate periodic sequential scans
-- on public.notificacoes by the Inngest push-notification-worker cron (*/5 * * * *):
--   SELECT ... FROM public.notificacoes
--   WHERE push_processed = false ORDER BY created_at ASC LIMIT 50
-- Does not alter RLS, grants, or table schema.
SET LOCAL lock_timeout = '4s';
CREATE INDEX IF NOT EXISTS ix_notificacoes_push_pending_created_at
  ON public.notificacoes (created_at ASC)
  WHERE push_processed = false;
