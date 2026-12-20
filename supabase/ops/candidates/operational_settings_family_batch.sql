-- Candidate: install only after isolated PG17 validation and incremental migration generation.
-- One database transaction; reuse the existing membership writer and its fiscal safeguards.
BEGIN;
CREATE OR REPLACE FUNCTION public.klasse_associar_agregado_lote_v1(
 p_escola_id uuid,p_alunos uuid[],p_agregado_id uuid,p_confirmado boolean,
 p_nome text DEFAULT NULL,p_telefone text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_group uuid:=p_agregado_id; v_aluno uuid; v_result jsonb; v_count integer;
BEGIN
 IF auth.uid() IS NULL OR NOT public.klasse_auth_session_live()
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin_escola','admin','secretaria','financeiro','admin_financeiro','staff_admin']),false)
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_confirmado IS DISTINCT FROM true OR coalesce(cardinality(p_alunos),0) NOT BETWEEN 1 AND 13
 OR array_position(p_alunos,NULL::uuid) IS NOT NULL
 OR (SELECT count(DISTINCT id) FROM unnest(p_alunos) AS u(id))<>cardinality(p_alunos)
 OR (v_group IS NULL AND length(btrim(coalesce(p_nome,''))) NOT BETWEEN 2 AND 160)
 OR length(coalesce(p_telefone,''))>40
 THEN RAISE EXCEPTION 'FAMILY_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 -- Share the same transaction lock as the canonical writer.
 PERFORM pg_advisory_xact_lock(hashtextextended('klasse-family:'||p_escola_id::text,0));
 SELECT count(*) INTO v_count FROM public.alunos a
 WHERE a.escola_id=p_escola_id AND a.id=ANY(p_alunos) AND a.deleted_at IS NULL;
 IF v_count<>cardinality(p_alunos) THEN RAISE EXCEPTION 'FAMILY_STUDENT_UNAVAILABLE' USING ERRCODE='22023'; END IF;
 IF v_group IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.financeiro_agregados_familiares f WHERE f.escola_id=p_escola_id AND f.id=v_group)
 THEN RAISE EXCEPTION 'FAMILY_NOT_FOUND' USING ERRCODE='22023'; END IF;
 -- Prevent a retry of a newly created group from generating a duplicate.
 IF v_group IS NULL AND EXISTS(SELECT 1 FROM public.financeiro_agregados_membros m WHERE m.aluno_id=ANY(p_alunos))
 THEN RAISE EXCEPTION 'FAMILY_MEMBER_CONFLICT' USING ERRCODE='23505'; END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro_agregados_membros m WHERE m.aluno_id=ANY(p_alunos) AND m.agregado_id IS DISTINCT FROM v_group)
 THEN RAISE EXCEPTION 'FAMILY_MEMBER_CONFLICT' USING ERRCODE='23505'; END IF;
 FOR v_aluno IN SELECT id FROM unnest(p_alunos) AS u(id) ORDER BY id LOOP
  v_result:=public.klasse_alterar_agregado_v1(p_escola_id,v_aluno,v_group,true,false,p_nome,p_telefone,NULL);
  IF v_result->>'ok' IS DISTINCT FROM 'true' OR v_result->>'agregado_id' IS NULL
  THEN RAISE EXCEPTION 'FAMILY_WRITE_FAILED'; END IF;
  v_group:=(v_result->>'agregado_id')::uuid;
 END LOOP;
 -- Individual recalculation counters may overlap as membership grows; do not sum them.
 RETURN jsonb_build_object('ok',true,'agregado_id',v_group,'alunos_confirmados',cardinality(p_alunos));
END $$;
REVOKE ALL ON FUNCTION public.klasse_associar_agregado_lote_v1(uuid,uuid[],uuid,boolean,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_associar_agregado_lote_v1(uuid,uuid[],uuid,boolean,text,text) TO authenticated;
COMMIT;
