-- Candidate only. Requires the custom-offering validator and audit trigger.
BEGIN;
CREATE FUNCTION public.confirmar_oferta_personalizada_v1(p_escola_id uuid,p_turma_id uuid,p_oferta_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_curso uuid; v_ano uuid; v_numero integer; v_turma public.turmas%ROWTYPE; v_marcada boolean;
BEGIN
 IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
   OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin_escola','admin','admin_secretaria','diretor']),false)
 THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501'; END IF;
 SELECT t.curso_id,t.ano_letivo_id,t.ano_letivo INTO v_curso,v_ano,v_numero
   FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id;
 IF NOT FOUND OR v_curso IS NULL OR v_ano IS NULL THEN RAISE EXCEPTION 'Turma indisponível.' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||v_curso::text||':'||v_ano::text,0));
 SELECT * INTO v_turma FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND OR (v_turma.curso_id,v_turma.ano_letivo_id,v_turma.ano_letivo) IS DISTINCT FROM (v_curso,v_ano,v_numero)
   OR v_turma.session_id IS DISTINCT FROM v_ano OR v_turma.status_validacao IS DISTINCT FROM 'ativo'
   OR v_turma.status_fecho IS DISTINCT FROM 'ABERTO'
   OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=v_ano AND y.escola_id=p_escola_id AND y.ativo)
 THEN RAISE EXCEPTION 'Turma indisponível.' USING ERRCODE='23514'; END IF;
 IF NOT coalesce(cc_security.allowed_turma(p_escola_id,p_turma_id,v_numero),false)
 THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501'; END IF;
 SELECT td.personalizada_turma INTO v_marcada FROM public.turma_disciplinas td
   WHERE td.id=p_oferta_id AND td.turma_id=p_turma_id AND td.escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Disciplina indisponível.' USING ERRCODE='23514'; END IF;
 IF NOT v_marcada THEN
   UPDATE public.turma_disciplinas SET personalizada_turma=true
     WHERE id=p_oferta_id AND turma_id=p_turma_id AND escola_id=p_escola_id;
 END IF;
 IF NOT internal.curricular_oferta_personalizada_valida_v1(p_escola_id,p_turma_id,p_oferta_id)
 THEN RAISE EXCEPTION 'Disciplina incompatível com a turma ou as opções curriculares.' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('ok',true,'oferta_id',p_oferta_id,'reused',v_marcada);
END $$;
REVOKE ALL ON FUNCTION public.confirmar_oferta_personalizada_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.confirmar_oferta_personalizada_v1(uuid,uuid,uuid) TO authenticated;
COMMIT;
