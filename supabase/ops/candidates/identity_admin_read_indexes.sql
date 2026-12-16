-- Companion to identity_admin_read.sql: indexes on existing hot tables.
-- Apply OUTSIDE a transaction (CREATE INDEX CONCURRENTLY) after identity_admin_read.sql.
-- Idempotent: safe to re-run. If a concurrent build was interrupted, drop the
-- INVALID index manually and run this file again.
CREATE INDEX CONCURRENTLY IF NOT EXISTS identity_admin_profile_audit_subject
 ON public.audit_logs ((coalesce(after->>'user_id',before->>'user_id')),created_at DESC)
 WHERE entity='profiles';
CREATE INDEX CONCURRENTLY IF NOT EXISTS identity_admin_profile_audit_entity
 ON public.audit_logs (entity_id,created_at DESC)
 WHERE entity='usuario' AND portal='super_admin';
-- Supports klasse_identity.admin_phone_conflict() without scanning profiles.
CREATE INDEX CONCURRENTLY IF NOT EXISTS identity_admin_profile_phone_lookup
 ON public.profiles (telefone)
 WHERE deleted_at IS NULL AND telefone IS NOT NULL;
