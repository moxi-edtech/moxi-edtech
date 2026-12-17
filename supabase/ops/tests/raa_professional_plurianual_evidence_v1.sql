\set ON_ERROR_STOP on
-- The helper fixture verifies only academic evidence; authenticated transport,
-- official writer and documentary archive have separate hosted acceptance.
CREATE SCHEMA internal;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,turma_id uuid,session_id uuid,
 ano_letivo integer,origem_transicao_matricula_id uuid,ativo boolean,status text);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,classe_id uuid,classe_num integer,session_id uuid,ano_letivo_id uuid);
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,numero integer);
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer);
CREATE TABLE public.historico_anos(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,matricula_id uuid,ano_letivo_id uuid,
 ano_letivo integer,snapshot_status text,resultado_final text);
CREATE TABLE public.historico_snapshot_locks(historico_ano_id uuid,escola_id uuid,matricula_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.exame_sessoes(id uuid PRIMARY KEY);
CREATE FUNCTION public.resolve_regime_academico(uuid) RETURNS jsonb LANGUAGE sql AS $$
 SELECT '{}'::jsonb /* lineage.version_id: fixture only */
$$;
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
 RETURN review || jsonb_build_object('estagio_activacao_bloqueada',EXISTS(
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
\ir ../../migration_candidates/raa_professional_plurianual_evidence_v1.sql

DO $test$
DECLARE escola uuid:='09000000-0000-4000-8000-000000000001';
 estranha uuid:='09000000-0000-4000-8000-000000000002';
 course uuid:='09000000-0000-4000-8000-000000000003';
 student uuid:='09000000-0000-4000-8000-000000000004';
 other_student uuid:='09000000-0000-4000-8000-000000000005';
 y uuid; turma uuid; m uuid; previous uuid; last_enrollment uuid; mid uuid; act jsonb; i integer;
BEGIN
 INSERT INTO public.cursos VALUES (course,escola);
 FOR i IN 10..13 LOOP
   y:=gen_random_uuid(); turma:=gen_random_uuid(); m:=gen_random_uuid();
   INSERT INTO public.anos_letivos VALUES(y,escola,2013+i);
   INSERT INTO public.turmas VALUES(turma,escola,course,NULL,i,y,y);
   INSERT INTO public.matriculas VALUES(m,escola,student,turma,y,2013+i,previous,i=13,
     CASE WHEN i=13 THEN 'ativo' ELSE 'concluido' END);
   IF i<13 THEN
     INSERT INTO public.historico_anos VALUES(m,escola,student,m,y,2013+i,'fechado','aprovado');
     INSERT INTO public.historico_snapshot_locks VALUES(m,escola,m,y,'fechado');
   END IF;
   IF i=12 THEN mid:=m; END IF;
   previous:=m;
 END LOOP;
 last_enrollment:=m;
 act:=internal.raa_professional_path_evidence_v1(escola,last_enrollment);
 IF act->>'estado' IS DISTINCT FROM 'historico_confirmado' OR jsonb_array_length(act->'classes')<>3
   OR act#>>'{classes,0,classe}' IS DISTINCT FROM '10' OR act#>>'{classes,2,estado}' IS DISTINCT FROM 'confirmada'
   THEN RAISE EXCEPTION 'Validated lineage not preserved: %',act; END IF;
 UPDATE public.historico_snapshot_locks SET status='reaberto' WHERE matricula_id=mid;
 act:=internal.raa_professional_path_evidence_v1(escola,last_enrollment);
 IF act->>'estado' IS DISTINCT FROM 'historico_por_confirmar' OR act#>>'{classes,2,estado}' IS DISTINCT FROM 'fecho_por_confirmar'
   THEN RAISE EXCEPTION 'Reopened history accepted: %',act; END IF;
 UPDATE public.matriculas SET aluno_id=other_student WHERE id=mid;
 act:=internal.raa_professional_path_evidence_v1(escola,last_enrollment);
 IF act#>>'{classes,2,estado}' IS DISTINCT FROM 'sem_vinculo' OR act#>>'{classes,2,ano}' IS NOT NULL
   THEN RAISE EXCEPTION 'Other student history disclosed: %',act; END IF;
 UPDATE public.matriculas SET aluno_id=student,escola_id=estranha WHERE id=mid;
 IF internal.raa_professional_path_evidence_v1(escola,last_enrollment)#>>'{classes,2,estado}' IS DISTINCT FROM 'sem_vinculo'
   THEN RAISE EXCEPTION 'Other school history accepted'; END IF;
 UPDATE public.matriculas SET escola_id=escola WHERE id=mid;
 UPDATE public.matriculas SET origem_transicao_matricula_id=last_enrollment WHERE id=mid;
 IF internal.raa_professional_path_evidence_v1(escola,last_enrollment)#>>'{classes,1,estado}' IS DISTINCT FROM 'sem_vinculo'
   THEN RAISE EXCEPTION 'Cyclic lineage accepted'; END IF;
 IF has_function_privilege('authenticated','internal.raa_professional_path_evidence_v1(uuid,uuid)','EXECUTE')
   THEN RAISE EXCEPTION 'Private reader exposed'; END IF;
END
$test$;
SELECT 'RAA_PROFESSIONAL_PLURIANUAL_EVIDENCE_PASSED' AS marker;
