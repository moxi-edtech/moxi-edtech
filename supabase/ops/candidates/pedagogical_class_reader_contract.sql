-- Incremental reader contract. Same signature, owner and ACL; no new table grant.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc
     WHERE oid=to_regprocedure('public.get_turma_disciplinas_pedagogico(uuid,uuid)')) IS DISTINCT FROM 'a8245279879bcb470afafedd941e81b7'
 OR to_regprocedure('public.klasse_institutional_membership_authority(uuid)') IS NULL
 OR to_regprocedure('cc_security.allowed_turma(uuid,uuid,integer)') IS NULL
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_READER_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION public.get_turma_disciplinas_pedagogico(p_escola_id uuid, p_turma_id uuid)
RETURNS TABLE(id uuid, turma_id uuid, disciplina_id uuid, disciplina_nome text,
 professor_nome text, professor_email text, periodos_ativos integer[], carga_horaria_semanal integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $reader$
DECLARE v_authority jsonb; v_rotation jsonb; v_dp boolean;
BEGIN
 IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_turma_id IS NULL
    OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
    OR public.klasse_auth_session_live() IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
 v_rotation := public.klasse_password_rotation_status();
 IF v_rotation->>'required' IS DISTINCT FROM 'false'
    OR v_rotation->>'session_stale' IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
 v_authority := public.klasse_institutional_membership_authority(p_escola_id);
 v_dp := coalesce(v_authority->>'membership_role'='diretor_pedagogico',false);
 IF v_dp THEN
   IF v_authority->>'user_id' IS DISTINCT FROM auth.uid()::text
      OR v_authority->>'school_id' IS DISTINCT FROM p_escola_id::text
      OR NOT coalesce(v_authority->'capabilities' ?& ARRAY['classes.read','teachers.read'],false)
   THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSIF v_authority IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,
       ARRAY['admin_escola','admin','secretaria','staff_admin']),false) THEN
   -- Preserve the explicit legacy global exception, after live-session checks.
   IF NOT coalesce(public.check_super_admin_role(),false) THEN
     RAISE EXCEPTION 'PEDAGOGICAL_CLASS_READ_FORBIDDEN' USING ERRCODE='42501';
   END IF;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.id=p_turma_id
     AND t.ano_letivo IS NOT NULL AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN QUERY
 SELECT td.id, td.turma_id, cm.disciplina_id, dc.nome, prof.nome,
        CASE WHEN v_dp THEN NULL::text ELSE prof.email::text END,
        td.periodos_ativos, coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal)::integer
 FROM public.turma_disciplinas td
 LEFT JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 LEFT JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id
 LEFT JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=td.escola_id
 LEFT JOIN public.profiles prof ON prof.user_id=pr.profile_id
 WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id
 ORDER BY dc.nome, td.id;
END $reader$;
NOTIFY pgrst, 'reload schema';
COMMIT;
