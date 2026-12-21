-- P0-1: business-rule errors must not use SQLSTATE 40001.
-- PostgREST treats 40001 as a serialization failure and repeats the transaction.
-- These functions raise 40001 for deterministic conditions (stale revision/CAS,
-- references to retired slots, repair scope) and for explicit try-lock sentinels.
-- Repeating the same request cannot succeed for the former and, for the latter,
-- the retry belongs to the client with a bound, not to an unbounded server loop.
--
-- Change: ERRCODE '40001' -> 'PT409' (HTTP 409, never retried by PostgREST).
-- Messages are unchanged, so the API routes keep matching on them.
-- Out of scope on purpose: public.horario_guard_row_lock keeps 40001 because
-- seven callers catch serialization_failure around it and translate it to PT409.
-- Genuine PostgreSQL serialization failures are not raised by these statements
-- and keep SQLSTATE 40001.
--
-- No data change, no replay. Each function must match the audited source
-- (md5 of prosrc, production 21/12/2026) or nothing is installed.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE FUNCTION pg_temp.p0_1_swap_errcode(p_sig text, p_md5 text, p_count integer)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  fn regprocedure := to_regprocedure(p_sig);
  src text; ddl text; acl aclitem[]; owner_oid oid; n integer;
BEGIN
  IF fn IS NULL THEN RAISE EXCEPTION 'P0-1: % is not installed; reconcile first.', p_sig; END IF;
  SELECT prosrc, pg_get_functiondef(oid), proacl, proowner
    INTO STRICT src, ddl, acl, owner_oid FROM pg_proc WHERE oid = fn;
  IF md5(src) <> p_md5 THEN
    RAISE EXCEPTION 'P0-1: % changed since the audit; reconcile before installing.', p_sig;
  END IF;
  SELECT count(*) INTO n FROM regexp_matches(ddl, $r$ERRCODE\s*=\s*'40001'$r$, 'gi');
  IF n <> p_count THEN
    RAISE EXCEPTION 'P0-1: % has % ERRCODE 40001 statements, expected %.', p_sig, n, p_count;
  END IF;
  ddl := regexp_replace(ddl, $r$ERRCODE\s*=\s*'40001'$r$, $r$ERRCODE='PT409'$r$, 'gi');
  IF position('40001' IN ddl) > 0 THEN
    RAISE EXCEPTION 'P0-1: % still references 40001 after the patch.', p_sig;
  END IF;
  EXECUTE ddl;  -- CREATE OR REPLACE: same oid, triggers and grants preserved
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid = fn
             AND (proowner <> owner_oid OR proacl IS DISTINCT FROM acl
                  OR prosrc ~ '40001' OR md5(prosrc) = p_md5)) THEN
    RAISE EXCEPTION 'P0-1: % post-check failed (owner, privileges or source).', p_sig;
  END IF;
END
$fn$;

SELECT pg_temp.p0_1_swap_errcode(sig, md5, n) FROM (VALUES
  ('internal.horario_active_slot_reference_guard()', '90169d9bc23c0035cfc77695d76eecde', 1),
  ('internal.horario_publish_selected_revision_v1(uuid,jsonb,jsonb,boolean,boolean,jsonb,jsonb)', '3dd507aa53edbcfc0dde64e0a0789b99', 13),
  ('public.horario_slots_save_revision_v1(uuid,jsonb,jsonb,boolean,boolean)', '9af24c6dafae6595d096d9c894555245', 8),
  ('public.school_teacher_repair_v1(uuid,uuid,text,text,uuid,uuid,jsonb)', '6fc1ade873b49075e9f818c4101073b2', 8),
  ('public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean,boolean)', 'fe6464a591c90cf56c61b4d6ce3c87f5', 2),
  ('public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean)', '0e4f65fd62421c766c76323d0ded45de', 1)
) AS v(sig, md5, n);

COMMIT;
