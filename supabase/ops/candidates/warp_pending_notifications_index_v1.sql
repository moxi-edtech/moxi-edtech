-- Independent from the timetable rollout. Requires evidence from the push queue
-- at representative volume before production. Run outside a transaction; check
-- index validity and predicate before and after. Never treat a namesake as success.
SET lock_timeout = '4s';
SET statement_timeout = '60s';
CREATE INDEX CONCURRENTLY ix_notificacoes_push_pending_created_at
  ON public.notificacoes (created_at ASC)
  WHERE push_processed = false;
