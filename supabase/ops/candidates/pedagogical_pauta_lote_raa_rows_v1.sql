-- Incremental candidate: scoped RAA rows for an in-flight official quarterly
-- batch item. The existing direct reader remains SECURITY INVOKER; no RLS or
-- raw table grants change. Install before publishing the matching app code.
BEGIN;
CREATE FUNCTION public.pauta_lote_raa_rows_v1(
 p_job uuid,p_school uuid,p_turma uuid,p_period uuid,p_actor uuid,p_token uuid,
 p_offerings uuid[],p_matriculas uuid[]
) RETURNS TABLE(matricula_id uuid,turma_disciplina_id uuid,trimestre integer,mac numeric,npt numeric,mt numeric,mfd_percurso numeric)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_item uuid; v_authority jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR p_actor IS NULL
  OR auth.uid() IS DISTINCT FROM p_actor OR p_token IS NULL
 THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ACTOR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- Existing authoritative job fence rechecks creator, school, polo, current
 -- permissions, cancellation, item processing state and exact period/year.
 v_item:=internal.pauta_lote_scope_v1(p_job,p_school,p_turma,p_period,'trimestral',p_actor,false);
 v_authority:=public.klasse_institutional_membership_authority(p_school);
 IF NOT coalesce(v_authority->'capabilities' ? 'grades.read',false)
 THEN RAISE EXCEPTION 'DOCUMENT_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.balcao_academic_operacoes b
  JOIN public.pautas_oficiais p ON p.id::text=b.resultado->>'id'
  WHERE b.actor_id=p_actor AND b.chave=v_item AND b.escola_id=p_school
   AND b.acao='preparar_publicacao'
   AND b.payload=jsonb_build_object('job_id',p_job,'turma_id',p_turma,'periodo_id',p_period,'tipo','trimestral')
   AND b.resultado->>'token'=p_token::text AND b.resultado->>'status'='PROCESSING'
   AND p.escola_id=p_school AND p.turma_id=p_turma AND p.periodo_letivo_id=p_period AND p.tipo='trimestral'
   AND p.status='PROCESSING' AND p.hash=p_token::text AND p.updated_at>now()-interval '15 minutes')
 THEN RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_CLAIM_INVALID' USING ERRCODE='42501'; END IF;
 IF coalesce(cardinality(p_offerings),0) NOT BETWEEN 1 AND 8
  OR coalesce(cardinality(p_matriculas),0) NOT BETWEEN 1 AND 25
  OR array_position(p_offerings,NULL) IS NOT NULL OR array_position(p_matriculas,NULL) IS NOT NULL
 THEN RAISE EXCEPTION 'RAA_DOCUMENT_SCOPE_INVALID' USING ERRCODE='23514'; END IF;
 -- Batch snapshots contain only current active enrollments. Enforce the
 -- exact cohort before entering the canonical three-term reader (which
 -- also requires exact marked offering identities and rejects duplicates).
 IF (SELECT count(*) FROM public.matriculas m JOIN public.turmas t
  ON t.id=m.turma_id AND t.escola_id=m.escola_id
  WHERE t.id=p_turma AND t.escola_id=p_school AND m.id=ANY(p_matriculas)
   AND m.session_id=t.ano_letivo_id AND m.ano_letivo=t.ano_letivo
   AND m.ativo IS TRUE AND m.status IN ('ativo','ativa','active'))<>cardinality(p_matriculas)
 THEN RAISE EXCEPTION 'RAA_DOCUMENT_SCOPE_MISMATCH' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT * FROM public.raa_document_period_rows_v1(p_school,p_turma,p_offerings,p_matriculas);
END $fn$;
REVOKE ALL ON FUNCTION public.pauta_lote_raa_rows_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid[],uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pauta_lote_raa_rows_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid[],uuid[]) TO authenticated;
COMMIT;
