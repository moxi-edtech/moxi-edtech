-- Companion to identity_polo_scope.sql: the composite unique index on the
-- existing escola_users table is required by the new composite foreign keys.
-- Apply OUTSIDE a transaction (CREATE INDEX CONCURRENTLY) BEFORE identity_polo_scope.sql.
-- Idempotent: safe to re-run. If a concurrent build was interrupted, drop the
-- INVALID index manually and run this file again.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS identity_membership_school_key
 ON public.escola_users(id,escola_id);
