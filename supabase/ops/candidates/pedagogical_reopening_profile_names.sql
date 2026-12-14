-- Proposed follow-up to mixed reader reconciliation; same ACL and signature.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.tenant_profiles_by_ids(uuid[])')) IS DISTINCT FROM 'ee71d61505875dbe4d85877cc6ec3fdf'
 THEN RAISE EXCEPTION 'PEDAGOGICAL_REOPENING_PROFILE_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION public.tenant_profiles_by_ids(p_user_ids uuid[])
 RETURNS TABLE(user_id uuid, nome text, email text, telefone text, role text, numero_processo_login text, escola_id uuid, current_escola_id uuid, created_at timestamp with time zone, last_login timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_escola_id uuid:=public.current_tenant_escola_id();
 v_authority jsonb;
 v_global boolean:=public.check_super_admin_role(); v_service boolean:=COALESCE(auth.role()='service_role',false);
BEGIN
  IF NOT v_service AND klasse_private.pedagogical_domain_restricted(v_escola_id) THEN
   IF v_escola_id IS NULL OR coalesce(cardinality(p_user_ids),0)>100
   THEN RAISE EXCEPTION 'PEDAGOGICAL_PROFILE_SCOPE' USING ERRCODE='42501'; END IF;
   v_authority:=klasse_private.institutional_membership_authority(v_escola_id);
   IF v_authority->>'user_id' IS DISTINCT FROM auth.uid()::text
   OR v_authority->>'school_id' IS DISTINCT FROM v_escola_id::text
   OR v_authority->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
   OR NOT coalesce((v_authority->'capabilities' ? 'teachers.read')
      OR ((v_authority->'capabilities' ? 'exams.review') AND (v_authority->'capabilities' ? 'exams.approve'))
      OR (v_authority->'capabilities' ? 'grades.reopen'),false)
   THEN RAISE EXCEPTION 'PEDAGOGICAL_PROFILE_FORBIDDEN' USING ERRCODE='42501'; END IF;
   RETURN QUERY SELECT p.user_id,p.nome,NULL::text,NULL::text,NULL::text,NULL::text,NULL::uuid,NULL::uuid,NULL::timestamptz,NULL::timestamptz
   FROM public.profiles p
   WHERE p.user_id=ANY(p_user_ids) AND p.deleted_at IS NULL
     AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=v_escola_id AND eu.user_id=p.user_id AND eu.tenant_type='k12' AND eu.papel='professor')
     AND (((v_authority->'capabilities' ? 'teachers.read') OR ((v_authority->'capabilities' ? 'exams.review') AND (v_authority->'capabilities' ? 'exams.approve')))
      AND EXISTS(SELECT 1 FROM public.professores pr WHERE pr.escola_id=v_escola_id AND pr.profile_id=p.user_id
       AND (NOT cc_security.is_enforced(v_escola_id) OR EXISTS(
         SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
         WHERE t.escola_id=v_escola_id AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
           AND cc_security.allowed_turma(v_escola_id,t.id,y.ano)
           AND (t.professor_titular_id=pr.id OR EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.professor_id=pr.id)
             OR EXISTS(SELECT 1 FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=t.escola_id AND tdp.turma_id=t.id AND tdp.professor_id=pr.id))))))
     OR ((v_authority->'capabilities' ? 'grades.reopen') AND EXISTS(
       SELECT 1 FROM public.excecoes_pauta e JOIN public.turmas t ON t.id=e.turma_id AND t.escola_id=e.escola_id
       JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
       WHERE e.escola_id=v_escola_id AND e.user_id=p.user_id AND e.ano_letivo_id=y.id
       AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano AND cc_security.allowed_turma(v_escola_id,t.id,y.ano)))
   ORDER BY p.user_id;
   RETURN;
 END IF;
 IF NOT v_service AND NOT v_global AND
  (auth.uid() IS NULL OR v_escola_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.escola_users eu JOIN public.profiles a ON a.user_id=eu.user_id
    WHERE eu.escola_id=v_escola_id AND eu.user_id=auth.uid() AND a.deleted_at IS NULL
  )) THEN RETURN; END IF;
 RETURN QUERY SELECT p.user_id,p.nome,p.email,p.telefone,p.role::text,p.numero_processo_login,p.escola_id,p.current_escola_id,p.created_at,u.last_sign_in_at
 FROM public.profiles p LEFT JOIN auth.users u ON u.id=p.user_id
 WHERE p.user_id=ANY(p_user_ids)
 AND (v_global OR v_service OR EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=p.user_id AND eu.escola_id=v_escola_id));
END $function$;
NOTIFY pgrst,'reload schema';
COMMIT;
