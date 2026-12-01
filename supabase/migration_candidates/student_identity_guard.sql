-- CANDIDATE ONLY: generate ordered migration with Supabase CLI and validate on disposable DB.
-- No production changes. All checks operate within a school.
BEGIN;
CREATE SCHEMA IF NOT EXISTS internal;
-- #525 owns the per-school transactional fence. Never create a second lock domain.
DO $$ BEGIN
  IF to_regprocedure('internal.archived_identity_fence(uuid)') IS NULL
    OR to_regclass('internal.archived_student_identity_fence') IS NULL THEN
    RAISE EXCEPTION 'IDENTITY_CANONICAL_FENCE_REQUIRED';
  END IF;
END $$;

-- Compatibility names only: normalization and expression indexes are owned by #525.
CREATE FUNCTION internal.student_identity_doc(p text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT internal.archived_student_doc(p)
$$;
CREATE FUNCTION internal.student_identity_name(p text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT internal.archived_student_name(p)
$$;
REVOKE ALL ON FUNCTION internal.student_identity_doc(text),internal.student_identity_name(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.student_identity_fence(p_escola_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
BEGIN
  IF p_escola_id IS NULL THEN RAISE EXCEPTION 'IDENTITY_SCHOOL_REQUIRED' USING ERRCODE='22023'; END IF;
  -- Serialize with the deployed #525 writers, including archived finance guards.
  PERFORM internal.archived_identity_fence(p_escola_id);
END $$;
REVOKE ALL ON FUNCTION internal.student_identity_fence(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION internal.student_identity_candidates(p_escola_id uuid,p_nome text,p_birth date,p_bi text,p_doc text)
RETURNS TABLE(aluno_id uuid) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT m.aluno_id FROM internal.archived_identity_matches(p_escola_id,'00000000-0000-0000-0000-000000000000'::uuid,p_nome,p_birth,p_bi,p_doc) m
$$;
REVOKE ALL ON FUNCTION internal.student_identity_candidates(uuid,text,date,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Adapter preserves the #518 error contract; #525 owns all identity decisions.
CREATE FUNCTION internal.student_identity_resolve(p_escola_id uuid,p_nome text,p_birth date,p_bi text,p_doc text,p_explicit_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
BEGIN
 IF p_escola_id IS NULL OR internal.student_identity_name(p_nome) IS NULL OR (p_birth IS NULL AND internal.student_identity_doc(p_bi) IS NULL AND internal.student_identity_doc(p_doc) IS NULL) THEN
  RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001';
 END IF;
 RETURN internal.resolve_student_identity(p_escola_id,p_nome,p_birth,p_bi,p_doc,p_explicit_id);
EXCEPTION WHEN SQLSTATE 'P0001' THEN
 IF SQLERRM='STUDENT_IDENTITY_CONFLICT' THEN RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001'; END IF;
 RAISE;
END $$;
REVOKE ALL ON FUNCTION internal.student_identity_resolve(uuid,text,date,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Existing zz_guard_new_student_identity and zz_archived_identity_fence remain in force.
COMMIT;
