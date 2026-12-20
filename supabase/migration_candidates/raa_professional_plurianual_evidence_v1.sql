-- Install only after the candidate for the published-curriculum resolver.
BEGIN;
DO $preflight$
BEGIN
 IF md5(pg_get_functiondef(to_regprocedure('internal.raa_professional_balcao_status_v1(uuid,uuid)')))
    IS DISTINCT FROM '8f4429ff548c70b67526dda46bd7a93d' THEN
   RAISE EXCEPTION 'Reconcile installed professional status before applying';
 END IF;
 IF position('lineage.version_id' in pg_get_functiondef('public.resolve_regime_academico(uuid)'::regprocedure))=0 THEN
   RAISE EXCEPTION 'Install published-curriculum resolver first';
 END IF;
END
$preflight$;

-- Evidence only. Never calculate a final result, infer missing years or write grades.
CREATE FUNCTION internal.raa_professional_path_evidence_v1(p_school uuid,p_enrollment uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $path$
DECLARE base record; prior record; origin uuid; v_year integer; v_class integer;
        closed_count integer; state text; accumulated jsonb:='[]'::jsonb;
        seen uuid[]; all_confirmed boolean:=true; chain_broken boolean:=false;
BEGIN
 SELECT m.id,m.aluno_id,m.ano_letivo,m.origem_transicao_matricula_id,t.curso_id,
        coalesce(t.classe_num,c.numero) AS class_number,al.ano AS session_year
 INTO base
 FROM public.matriculas m
 JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
   AND t.session_id=m.session_id AND coalesce(t.ano_letivo_id,t.session_id)=m.session_id
 JOIN public.anos_letivos al ON al.id=m.session_id AND al.escola_id=m.escola_id
 JOIN public.cursos co ON co.id=t.curso_id AND co.escola_id=t.escola_id
 LEFT JOIN public.classes c ON c.id=t.classe_id AND c.escola_id=t.escola_id
 WHERE m.id=p_enrollment AND m.escola_id=p_school AND m.aluno_id IS NOT NULL;
 IF NOT FOUND OR base.class_number IS NULL OR base.class_number NOT BETWEEN 10 AND 13
    OR base.ano_letivo IS NULL OR base.ano_letivo IS DISTINCT FROM base.session_year THEN
   RETURN jsonb_build_object('estado','contexto_por_confirmar','classes','[]'::jsonb);
 END IF;
 IF base.class_number=10 THEN
   RETURN jsonb_build_object('estado','nao_aplicavel','classes','[]'::jsonb);
 END IF;

 origin:=base.origem_transicao_matricula_id;
 seen:=ARRAY[base.id]; v_year:=base.ano_letivo;
 -- Follow recorded lineage, not names, unlinked imports or coincident years.
 FOR v_class IN REVERSE (base.class_number-1)..10 LOOP
   IF chain_broken OR origin IS NULL OR origin=ANY(seen) THEN
     state:='sem_vinculo'; chain_broken:=true;
   ELSE
     SELECT m.id,m.session_id,m.ano_letivo,m.origem_transicao_matricula_id,m.ativo,m.status
     INTO prior
     FROM public.matriculas m
     JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
       AND t.session_id=m.session_id AND coalesce(t.ano_letivo_id,t.session_id)=m.session_id
     JOIN public.anos_letivos al ON al.id=m.session_id AND al.escola_id=m.escola_id AND al.ano=m.ano_letivo
     LEFT JOIN public.classes c ON c.id=t.classe_id AND c.escola_id=t.escola_id
     WHERE m.id=origin AND m.escola_id=p_school AND m.aluno_id=base.aluno_id
       AND t.curso_id=base.curso_id AND coalesce(t.classe_num,c.numero)=v_class AND m.ano_letivo<v_year;
     IF NOT FOUND THEN
       state:='sem_vinculo'; chain_broken:=true;
     ELSE
       SELECT count(*)::int INTO closed_count
       FROM public.historico_anos h
       JOIN public.historico_snapshot_locks l ON l.historico_ano_id=h.id AND l.escola_id=h.escola_id
         AND l.matricula_id=h.matricula_id AND l.ano_letivo_id=h.ano_letivo_id AND l.status='fechado'
       WHERE h.escola_id=p_school AND h.aluno_id=base.aluno_id AND h.matricula_id=prior.id
         AND h.ano_letivo_id=prior.session_id AND h.ano_letivo=prior.ano_letivo
         AND h.snapshot_status='fechado' AND h.resultado_final IN ('aprovado','concluido');
       state:=CASE WHEN prior.ativo IS FALSE AND prior.status='concluido' AND closed_count=1
                   THEN 'confirmada' ELSE 'fecho_por_confirmar' END;
       seen:=array_append(seen,prior.id); origin:=prior.origem_transicao_matricula_id;
       v_year:=prior.ano_letivo;
     END IF;
   END IF;
   all_confirmed:=all_confirmed AND state='confirmada';
   accumulated:=jsonb_build_array(jsonb_build_object(
     'classe',v_class,'ano',CASE WHEN chain_broken THEN NULL ELSE v_year END,'estado',state
   )) || accumulated;
 END LOOP;
 RETURN jsonb_build_object('estado',CASE WHEN all_confirmed THEN 'historico_confirmado'
   ELSE 'historico_por_confirmar' END,'classes',accumulated);
END
$path$;
REVOKE ALL ON FUNCTION internal.raa_professional_path_evidence_v1(uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION internal.raa_professional_balcao_status_v1(p_escola uuid, p_matricula uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE review jsonb; p_count integer; s public.exame_sessoes%ROWTYPE; grade numeric;
 today date:=(now() AT TIME ZONE 'Africa/Luanda')::date; blocked boolean; course uuid; pap_model jsonb; items jsonb;
BEGIN
 review:=internal.raa_professional_curricular_review_v1(p_escola,p_matricula);
 SELECT t.curso_id INTO course FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
 WHERE m.id=p_matricula AND m.escola_id=p_escola AND t.session_id=m.session_id;
 pap_model:=internal.raa_professional_default_snapshot_v1(p_escola,course,'pap');
 SELECT coalesce(jsonb_agg(c.value||CASE WHEN c.value->>'tipo'='estagio' AND td.id IS NOT NULL THEN jsonb_build_object(
   'modelo_estado',CASE WHEN td.avaliacao_modelo_snapshot->>'tipo'='estagio' AND td.avaliacao_modelo_snapshot->>'estado'='resolvido'
   THEN 'resolvido' WHEN (c.value->>'avaliacoes')::integer>0 THEN 'legado_com_instrumentos' ELSE 'por_preparar' END)
   ELSE '{}'::jsonb END ORDER BY c.ord),'[]'::jsonb) INTO items
 FROM jsonb_array_elements(review->'componentes') WITH ORDINALITY c(value,ord)
 LEFT JOIN public.turma_disciplinas td ON td.id=(c.value->>'turma_disciplina_id')::uuid AND td.escola_id=p_escola;
 review:=jsonb_set(review,'{componentes}',items);
 SELECT count(*)::integer INTO p_count FROM internal.raa_pap_policy_candidates_v1(today);
 SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE
 (conrelid='public.exame_sessoes'::regclass AND conname='raa_pap_activation_gate_v1') OR
 (conrelid='public.exame_resultados'::regclass AND conname='raa_pap_result_activation_gate_v1')) INTO blocked;
 SELECT * INTO s FROM public.exame_sessoes WHERE escola_id=p_escola AND pap_matricula_id=p_matricula AND tipo='pap' AND estado='publicada';
 IF FOUND THEN
 SELECT r.nota INTO grade FROM public.exame_resultados r WHERE r.escola_id=p_escola AND r.matricula_id=p_matricula
 AND r.exame_sessao_id=s.id AND r.alvo_pap AND r.estado='validado';
 END IF;
 RETURN review || jsonb_build_object(
 'percurso', CASE WHEN review#>>'{regime,curso_curriculo_id}' IS NOT NULL
   THEN internal.raa_professional_path_evidence_v1(p_escola,p_matricula)
   ELSE jsonb_build_object('estado','contexto_por_confirmar','classes','[]'::jsonb) END,
 'estagio_activacao_bloqueada',EXISTS(
 SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.modelos_avaliacao'::regclass
 AND conname='raa_typed_model_default_activation_gate_v1'),'pap',jsonb_build_object(
 'estado',CASE WHEN s.id IS NOT NULL AND grade IS NOT NULL THEN 'publicada'
 WHEN review#>>'{regime,etapa_terminal}' IS DISTINCT FROM 'true' THEN 'nao_aplicavel'
 WHEN p_count<>1 THEN 'politica_indisponivel'
 WHEN pap_model IS NULL THEN 'modelo_indisponivel'
 ELSE 'aguarda_activacao' END,
 'nota',grade,'decisao',CASE WHEN grade IS NOT NULL THEN s.pap_acta->>'decisao_registada' ELSE NULL END,
 'modelo_disponivel',pap_model IS NOT NULL,
 'activacao_bloqueada',blocked));
END $function$
;

COMMIT;
