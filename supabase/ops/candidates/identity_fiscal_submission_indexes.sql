-- Companion to identity_fiscal_submission_separation.sql: unique index on the
-- existing fiscal events table. Apply OUTSIDE a transaction (CREATE INDEX
-- CONCURRENTLY) after identity_fiscal_submission_separation.sql.
-- Idempotent: safe to re-run. If a concurrent build was interrupted, drop the
-- INVALID index manually and run this file again.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS identity_fiscal_submission_once
 ON public.fiscal_documentos_eventos(documento_id)
 WHERE tipo_evento='SUBMISSAO_AUTORIZADA';
