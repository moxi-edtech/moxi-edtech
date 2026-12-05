\set ON_ERROR_STOP on
\ir raa_offering_model_inheritance_v1.sql
-- Reduced test schema for the combined model writer; actual documentary,
-- exam-context and publication guards have separate regression fixtures.
ALTER TABLE public.anos_letivos ADD COLUMN ativo boolean DEFAULT true,ADD COLUMN data_inicio date DEFAULT CURRENT_DATE-100,ADD COLUMN data_fim date DEFAULT CURRENT_DATE+100;
ALTER TABLE public.turmas ADD COLUMN status_fecho text DEFAULT 'ABERTO';
ALTER TABLE public.periodos_letivos ADD COLUMN trava_notas_em timestamptz,ADD COLUMN data_inicio date DEFAULT CURRENT_DATE-30,
 ADD COLUMN data_fim date DEFAULT CURRENT_DATE+30,ADD COLUMN source_template_id uuid,ADD COLUMN source_item_id uuid;
CREATE TABLE public.calendario_templates(id uuid PRIMARY KEY,is_oficial boolean,estado text,ano_base int);
CREATE TABLE public.calendario_template_items(id uuid PRIMARY KEY,template_id uuid,tipo text,numero int,data_inicio date,data_fim date);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,session_id uuid,ano_letivo int,aluno_id uuid,ativo boolean,status text);
CREATE TABLE public.pauta_conclusoes(escola_id uuid,turma_disciplina_id uuid);
CREATE TABLE public.pautas_oficiais(escola_id uuid,turma_id uuid);
CREATE TABLE public.historico_anos(escola_id uuid,turma_id uuid,ano_letivo_id uuid);
CREATE TABLE public.exame_sessoes(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,turma_id uuid,tipo text,modalidade text,estado text,
 data_inicio date,data_fim date,created_by uuid,pap_matricula_id uuid,pap_acta jsonb,pap_policy_version_id uuid,updated_at timestamptz,updated_by uuid);
CREATE TABLE public.exame_componentes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,exame_sessao_id uuid,codigo text,peso numeric,nota_max numeric);
CREATE TABLE public.exame_resultados(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,exame_sessao_id uuid,exame_componente_id uuid,matricula_id uuid,
 aluno_id uuid,estado text,nota numeric,lancado_por uuid,lancado_em timestamptz,alvo_pap boolean,updated_by uuid,turma_disciplina_id uuid);
CREATE FUNCTION internal.raa_documentary_require_actor_v1(e uuid) RETURNS uuid LANGUAGE plpgsql STABLE AS $$
BEGIN
 IF auth.uid() IS NULL OR e IS DISTINCT FROM public.current_tenant_escola_id() OR NOT public.raa_has_exact_school_role(e,ARRAY['diretor'])
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN auth.uid();
END $$;
CREATE FUNCTION internal.raa_pap_act_snapshot_v1(uuid,uuid,uuid,uuid,text,text,text,date,text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('object_id',$4,'version',$5,'sha256',$6,'referencia',$7,'data_realizacao',$8,
 'decisao_registada',$9,'policy_version_id','00000000-0000-4000-8000-000000000097','conferido_por',auth.uid())
$$;
INSERT INTO public.calendario_templates VALUES('00000000-0000-4000-8000-000000000090',true,'PUBLICADO',2026);
INSERT INTO public.calendario_template_items VALUES('00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000090','PERIODO_LETIVO',1,CURRENT_DATE-30,CURRENT_DATE+30);
UPDATE public.periodos_letivos SET source_template_id='00000000-0000-4000-8000-000000000090',source_item_id='00000000-0000-4000-8000-000000000091';
INSERT INTO public.matriculas VALUES('00000000-0000-4000-8000-000000000085','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000052','00000000-0000-4000-8000-000000000050',2026,'00000000-0000-4000-8000-000000000086',true,'ativo');
CREATE FUNCTION internal.raa_professional_curricular_review_v1(p_escola uuid,p_matricula uuid) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
BEGIN
 PERFORM internal.raa_documentary_require_actor_v1(p_escola);
 RETURN jsonb_build_object('regime',jsonb_build_object('etapa_terminal',true),'componentes',
 (SELECT coalesce(jsonb_agg(jsonb_build_object('tipo','estagio','turma_disciplina_id',td.id,'avaliacoes',
 (SELECT count(*) FROM public.avaliacoes a WHERE a.turma_disciplina_id=td.id))), '[]'::jsonb)
 FROM public.turma_disciplinas td WHERE td.escola_id=p_escola AND td.curso_matriz_id='00000000-0000-4000-8000-000000000071'));
END $$;
CREATE FUNCTION internal.raa_pap_policy_candidates_v1(date) RETURNS SETOF integer LANGUAGE sql STABLE AS $$ SELECT 1 $$;
\ir ../../migration_candidates/raa_professional_model_execution_v1.sql
DO $$ BEGIN
 BEGIN PERFORM public.raa_prepare_stage_v1('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000085','00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000053');
 RAISE EXCEPTION 'activation gate bypassed';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%ACTIVATION_PENDING%' THEN RAISE; END IF; END;
END $$;
BEGIN;
-- No production gate is removed; only this disposable transaction enables
-- candidate professional models.
ALTER TABLE public.modelos_avaliacao DROP CONSTRAINT raa_typed_model_default_activation_gate_v1;
DO $$
DECLARE e uuid:='00000000-0000-4000-8000-000000000010'; c uuid:='00000000-0000-4000-8000-000000000020';
 t uuid:='00000000-0000-4000-8000-000000000052'; m uuid:='00000000-0000-4000-8000-000000000085';
 td uuid:='00000000-0000-4000-8000-000000000081'; old_td uuid:='00000000-0000-4000-8000-000000000080';
 p uuid:='00000000-0000-4000-8000-000000000053'; s uuid:='00000000-0000-4000-8000-000000000098';
 o uuid:='00000000-0000-4000-8000-000000000099'; pap uuid; r jsonb; snap jsonb;
BEGIN
 INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,periodos_ativos)
 VALUES(td,e,t,'00000000-0000-4000-8000-000000000071',ARRAY[1]);
 IF (SELECT avaliacao_modelo_snapshot->>'estado' FROM public.turma_disciplinas WHERE id=td) IS DISTINCT FROM 'pendente_modelo'
 THEN RAISE EXCEPTION 'fixture pending offering absent'; END IF;
 UPDATE public.modelos_avaliacao SET componentes='[{"code":"DESEMPENHO","peso":60},{"code":"RELATORIO","peso":40},{"code":"INACTIVO","peso":0,"ativo":false}]'
 WHERE id='00000000-0000-4000-8000-000000000031';
 PERFORM public.raa_set_model_default_v1(e,NULL,'estagio','00000000-0000-4000-8000-000000000031');
 SET LOCAL ROLE authenticated;
 r:=public.raa_prepare_stage_v1(e,m,old_td,p);
 IF r->>'code' IS DISTINCT FROM 'RAA_STAGE_REVIEW_EXISTING_EVIDENCE' THEN RAISE EXCEPTION 'legacy evidence not protected %',r; END IF;
 r:=public.raa_prepare_stage_v1(e,m,td,p);
 IF r->>'instrumentos_criados' IS DISTINCT FROM '2' OR r->>'vinculo_regularizado' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'preparation failed %',r; END IF;
 r:=public.raa_prepare_stage_v1(e,m,td,p);
 IF r->>'instrumentos_criados' IS DISTINCT FROM '0' OR r->>'vinculo_regularizado' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'retry not idempotent %',r; END IF;
 BEGIN PERFORM public.raa_prepare_stage_v1('00000000-0000-4000-8000-000000000099',m,td,p);
 RAISE EXCEPTION 'foreign school allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.actor','00000000-0000-4000-8000-000000000012',true);
 BEGIN PERFORM public.raa_prepare_stage_v1(e,m,td,p); RAISE EXCEPTION 'finance allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.actor','00000000-0000-4000-8000-000000000011',true);
 RESET ROLE;
 IF (SELECT sum(peso) FROM public.avaliacoes WHERE turma_disciplina_id=td) IS DISTINCT FROM 100::numeric
 OR (SELECT count(*) FROM public.avaliacoes WHERE turma_disciplina_id=old_td)<>1 THEN RAISE EXCEPTION 'wrong instruments or old instrument changed'; END IF;
 BEGIN PERFORM count(*) FROM internal.raa_stage_instruments_v1('{"tipo":"estagio","estado":"resolvido","componentes":[{"code":"MAC","peso":100}]}');
 RAISE EXCEPTION 'quarterly code accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM count(*) FROM internal.raa_stage_instruments_v1('{"tipo":"estagio","estado":"resolvido","componentes":[{"code":"RELATORIO","peso":90}]}');
 RAISE EXCEPTION 'incomplete weights accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM internal.raa_publish_pap_act_v1(e,m,s,o,'v1',repeat('a',64),'Acta oficial',CURRENT_DATE,'aprovado',15);
 RAISE EXCEPTION 'missing PAP model allowed'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%PAP_MODEL_REQUIRED%' THEN RAISE; END IF; END;
 r:=internal.raa_professional_balcao_status_v1(e,m);
 IF r#>>'{pap,estado}' IS DISTINCT FROM 'modelo_indisponivel'
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'componentes') j WHERE j->>'modelo_estado'='legado_com_instrumentos')
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'componentes') j WHERE j->>'modelo_estado'='resolvido')
 THEN RAISE EXCEPTION 'readiness failed %',r; END IF;
 PERFORM public.raa_set_model_default_v1(e,NULL,'pap','00000000-0000-4000-8000-000000000032');
 pap:=public.raa_set_model_default_v1(e,c,'pap','00000000-0000-4000-8000-000000000032');
 UPDATE public.modelos_avaliacao SET formula='{"tipo":"jury-model-v1"}' WHERE id=pap;
 r:=internal.raa_publish_pap_act_v1(e,m,s,o,'v1',repeat('a',64),'Acta oficial',CURRENT_DATE,'aprovado',15);
 SELECT pap_acta->'modelo_pap' INTO snap FROM public.exame_sessoes WHERE id=s;
 IF snap->>'modelo_id' IS DISTINCT FROM pap::text OR snap->>'origem' IS DISTINCT FROM 'curso' OR snap#>>'{formula,tipo}' IS DISTINCT FROM 'jury-model-v1'
 OR r->>'autoriza_conclusao' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'PAP model binding failed %',snap; END IF;
 UPDATE public.modelos_avaliacao SET formula='{"tipo":"jury-model-v2"}' WHERE id=pap;
 r:=internal.raa_publish_pap_act_v1(e,m,s,o,'v1',repeat('a',64),'Acta oficial',CURRENT_DATE,'aprovado',15);
 IF r->>'reused' IS DISTINCT FROM 'true' OR (SELECT pap_acta->'modelo_pap' FROM public.exame_sessoes WHERE id=s) IS DISTINCT FROM snap
 OR (SELECT count(*) FROM public.exame_resultados WHERE exame_sessao_id=s)<>1 THEN RAISE EXCEPTION 'PAP retry changed original model'; END IF;
END $$;
ROLLBACK;
SELECT 'RAA_PROFESSIONAL_MODEL_EXECUTION_FIXTURE_PASSED' AS marker;
