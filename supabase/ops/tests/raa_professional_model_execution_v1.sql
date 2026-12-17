\set ON_ERROR_STOP on
\ir raa_offering_model_inheritance_v1.sql
-- Reduced test schema for the combined model writer; actual documentary,
-- exam-context and publication guards have separate regression fixtures.
ALTER TABLE public.anos_letivos ADD COLUMN ativo boolean DEFAULT true,ADD COLUMN data_inicio date DEFAULT CURRENT_DATE-100,ADD COLUMN data_fim date DEFAULT CURRENT_DATE+100;
ALTER TABLE public.turmas ADD COLUMN status_fecho text DEFAULT 'ABERTO';
ALTER TABLE public.periodos_letivos ADD COLUMN trava_notas_em timestamptz,ADD COLUMN data_inicio date DEFAULT CURRENT_DATE-30,
 ADD COLUMN data_fim date DEFAULT CURRENT_DATE+30,ADD COLUMN source_template_id uuid,ADD COLUMN source_item_id uuid,ADD COLUMN offering_id uuid;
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
-- Minimal contracts for executing the actual batch body, not a second writer.
ALTER TABLE public.turma_disciplinas ADD COLUMN professor_id uuid;
ALTER TABLE public.matriculas ADD COLUMN created_at timestamptz DEFAULT now(),ADD COLUMN status_fecho_origem text;
ALTER TABLE public.historico_anos ADD COLUMN matricula_id uuid,ADD COLUMN resultado_final text;
CREATE TABLE public.professores(id uuid,profile_id uuid,escola_id uuid);
CREATE TABLE public.turma_disciplinas_professores(escola_id uuid,turma_id uuid,disciplina_id uuid,professor_id uuid);
CREATE TABLE public.notas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,avaliacao_id uuid REFERENCES public.avaliacoes(id) ON DELETE CASCADE,matricula_id uuid,valor numeric,is_isento boolean,updated_at timestamptz DEFAULT now(),UNIQUE(escola_id,matricula_id,avaliacao_id));
CREATE TABLE public.audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb);
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
CREATE FUNCTION public.can_write_historical_grade(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.resolve_regime_academico(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"escala":"quantitativa_secundario"}'::jsonb $$;
\ir ../../migration_candidates/raa_professional_model_execution_v1.sql
-- Minimal legacy reference surfaces. Production partitioning and installed
-- triggers are verified separately in incremental homologation.
CREATE TABLE public.lancamentos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),avaliacao_id uuid,matricula_id uuid,escola_id uuid);
CREATE TABLE public.notas_avaliacoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),avaliacao_id uuid,matricula_id uuid);
\ir ../../migration_candidates/raa_professional_grade_writer_v1.sql
-- Real import function with reduced ledger; seed legacy reference before guard.
ALTER TABLE public.notas ADD UNIQUE(matricula_id,avaliacao_id);
-- Reduced reference surfaces for the canonical legacy reconciliation.
ALTER TABLE public.historico_anos ADD COLUMN id uuid DEFAULT gen_random_uuid();
CREATE TABLE public._bk_20260924_notas(avaliacao_id uuid);
CREATE TABLE public.calendario_avaliacoes_auditoria(avaliacao_id uuid);
CREATE TABLE public.calendario_avaliacoes(escola_id uuid,turma_disciplina_id uuid);
CREATE TABLE public.melhoria_nota_pedidos(escola_id uuid,turma_disciplina_id uuid);
CREATE TABLE public.reapreciacao_pedidos(escola_id uuid,turma_disciplina_id uuid);
CREATE TABLE public.documentos_emitidos(escola_id uuid,dados_snapshot jsonb);
CREATE TABLE public.historico_disciplinas(historico_ano_id uuid,notas_detalhe jsonb);
CREATE TABLE public.official_document_exports(school_id uuid,input_snapshot jsonb,output_metadata jsonb);
CREATE TABLE public.outbox_events(escola_id uuid,payload jsonb,dedupe_key text);
CREATE TABLE public.outbox_notificacoes(escola_id uuid,payload jsonb);
CREATE TABLE public.communication_outbox(school_id uuid,source_entity_id uuid,metadata jsonb);
CREATE TABLE public.virada_importacoes(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_origem int,status text,aplicado_em timestamptz,updated_at timestamptz);
CREATE TABLE public.virada_importacao_linhas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),importacao_id uuid,escola_id uuid,linha int,status text,matricula_id uuid,aluno_id uuid,normalized_data jsonb,aplicado_em timestamptz);
INSERT INTO public.virada_importacoes VALUES('00000000-0000-4000-8000-000000000099','00000000-0000-4000-8000-000000000010',2026,'APROVADO',NULL,NULL);
INSERT INTO public.virada_importacao_linhas(importacao_id,escola_id,linha,status,matricula_id,aluno_id,normalized_data)
 SELECT '00000000-0000-4000-8000-000000000099',escola_id,1,'VALIDA','00000000-0000-4000-8000-000000000085','00000000-0000-4000-8000-000000000086',
 jsonb_build_object('avaliacao_id',id,'nota',15) FROM public.avaliacoes WHERE turma_disciplina_id='00000000-0000-4000-8000-000000000080';
\ir ../../migration_candidates/raa_professional_import_boundary_v1.sql
GRANT EXECUTE ON FUNCTION public.aplicar_virada_importacao(uuid) TO authenticated;

GRANT EXECUTE ON FUNCTION public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean) TO authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.raa_prepare_stage_v1('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000085','00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000053');
 RAISE EXCEPTION 'activation gate bypassed';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%ACTIVATION_PENDING%' THEN RAISE; END IF; END;
END $$;
BEGIN;
-- No production gate is removed; only this disposable transaction enables
-- candidate professional models.
ALTER TABLE public.modelos_avaliacao DROP CONSTRAINT raa_typed_model_default_activation_gate_v1;
\if :{?raa_disposable_concurrency}
SELECT set_config('fixture.professional_concurrency','true',true);
\endif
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
 -- Reject an offering-specific period in preparation (batch only uses shared periods).
 RESET ROLE;
 INSERT INTO public.periodos_letivos(id,escola_id,ano_letivo_id,tipo,numero,offering_id,data_inicio,data_fim,source_template_id,source_item_id)
 SELECT '00000000-0000-4000-8000-000000000089',escola_id,ano_letivo_id,tipo,numero,td,data_inicio,data_fim,source_template_id,source_item_id
 FROM public.periodos_letivos WHERE id=p;
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.raa_prepare_stage_v1(e,m,td,'00000000-0000-4000-8000-000000000089');
 RAISE EXCEPTION 'specialized period accepted'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%RAA_STAGE_PERIOD_INVALID%' THEN RAISE; END IF; END;
 -- Use the existing batch and its optimistic revision contract.
 r:=public.lancar_notas_batch(e,t,'00000000-0000-4000-8000-000000000061',td,1,'RELATORIO',
  jsonb_build_array(jsonb_build_object('aluno_id','00000000-0000-4000-8000-000000000086','matricula_id',m,'valor',0,'expected',NULL)),false);
 IF r->>'inserted' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'stage grade not inserted %',r; END IF;
 BEGIN PERFORM public.lancar_notas_batch(e,t,'00000000-0000-4000-8000-000000000061',td,1,'MAC',
  jsonb_build_array(jsonb_build_object('aluno_id','00000000-0000-4000-8000-000000000086','valor',10)),false);
  RAISE EXCEPTION 'quarterly grade accepted on stage';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%RAA_STAGE_INSTRUMENT_REQUIRED%' THEN RAISE; END IF; END;
 BEGIN PERFORM public.lancar_notas_batch(e,t,'00000000-0000-4000-8000-000000000061',old_td,1,'MAC',
  jsonb_build_array(jsonb_build_object('aluno_id','00000000-0000-4000-8000-000000000086','valor',10)),false);
  RAISE EXCEPTION 'legacy stage grade accepted';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%RAA_STAGE_MODEL_REQUIRED%' THEN RAISE; END IF; END;
 PERFORM set_config('fixture.actor','00000000-0000-4000-8000-000000000012',true);
 BEGIN PERFORM public.lancar_notas_batch(e,t,'00000000-0000-4000-8000-000000000061',td,1,'RELATORIO',
  jsonb_build_array(jsonb_build_object('aluno_id','00000000-0000-4000-8000-000000000086','valor',10)),false);
  RAISE EXCEPTION 'financial grade accepted';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%RAA_STAGE_FORBIDDEN%' THEN RAISE; END IF; END;
 PERFORM set_config('fixture.actor','00000000-0000-4000-8000-000000000011',true);
 RESET ROLE;
 IF (SELECT count(*) FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id WHERE a.turma_disciplina_id=td AND n.valor=0 AND a.tipo='RELATORIO' AND a.peso=40)<>1
  OR (SELECT count(*) FROM public.avaliacoes WHERE turma_disciplina_id=td)<>2
 THEN RAISE EXCEPTION 'stage grade modified instruments or lost zero'; END IF;
 -- Reject already staged legacy imports and new indirect references.
 BEGIN PERFORM public.aplicar_virada_importacao('00000000-0000-4000-8000-000000000099');
 RAISE EXCEPTION 'legacy stage import accepted'; EXCEPTION WHEN check_violation THEN
 IF SQLERRM NOT LIKE '%RAA_STAGE_IMPORT_NOT_SUPPORTED%' THEN RAISE; END IF; END;
 IF (SELECT status FROM public.virada_importacoes WHERE id='00000000-0000-4000-8000-000000000099')<>'APROVADO'
 OR EXISTS(SELECT 1 FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id WHERE a.turma_disciplina_id=old_td)
 THEN RAISE EXCEPTION 'legacy import rollback failed'; END IF;
 BEGIN INSERT INTO public.virada_importacao_linhas(importacao_id,escola_id,linha,status,matricula_id,aluno_id,normalized_data)
 SELECT '00000000-0000-4000-8000-000000000099',e,2,'VALIDA',m,'00000000-0000-4000-8000-000000000086',
 jsonb_build_object('avaliacao_id',a.id,'nota',10) FROM public.avaliacoes a WHERE a.turma_disciplina_id=td LIMIT 1;
 RAISE EXCEPTION 'stage reference accepted'; EXCEPTION WHEN check_violation THEN
 IF SQLERRM NOT LIKE '%RAA_STAGE_IMPORT_NOT_SUPPORTED%' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.virada_importacao_linhas(importacao_id,escola_id,linha,status,normalized_data)
 VALUES('00000000-0000-4000-8000-000000000099',e,3,'VALIDA','{"avaliacao_id":"00000000-0000-4000-8000-000000000098","nota":10}');
 RAISE EXCEPTION 'orphan reference accepted'; EXCEPTION WHEN check_violation THEN
 IF SQLERRM NOT LIKE '%RAA_IMPORT_ASSESSMENT_REFERENCE_INVALID%' THEN RAISE; END IF; END;
 -- DML boundary: even the fixture owner cannot bypass the typed integrity
 -- contract, and existing legacy assessments remain untouched.
 BEGIN INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
 VALUES(e,td,p,2026,1,'MAC','MAC',1,20);
 RAISE EXCEPTION 'direct quarterly assessment accepted';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%RAA_STAGE_INSTRUMENT_REQUIRED%' THEN RAISE; END IF; END;
 BEGIN UPDATE public.avaliacoes SET peso=50 WHERE turma_disciplina_id=td AND tipo='RELATORIO';
 RAISE EXCEPTION 'stage assessment mutable';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%RAA_STAGE_INSTRUMENT_IMMUTABLE%' THEN RAISE; END IF; END;
 BEGIN DELETE FROM public.avaliacoes WHERE turma_disciplina_id=old_td;
 RAISE EXCEPTION 'legacy assessment deleted';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%RAA_STAGE_DELETE_REQUIRES_RECONCILIATION%' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.notas(escola_id,avaliacao_id,matricula_id,valor)
 SELECT e,id,m,0 FROM public.avaliacoes WHERE turma_disciplina_id=old_td;
 RAISE EXCEPTION 'legacy assessment grade accepted';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%RAA_STAGE_MODEL_REQUIRED%' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.lancamentos(escola_id,avaliacao_id,matricula_id)
 SELECT e,id,m FROM public.avaliacoes WHERE turma_disciplina_id=td AND tipo='RELATORIO';
 RAISE EXCEPTION 'legacy ledger accepted stage';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%RAA_STAGE_LEGACY_WRITER_FORBIDDEN%' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.notas_avaliacoes(avaliacao_id,matricula_id)
 SELECT id,m FROM public.avaliacoes WHERE turma_disciplina_id=td AND tipo='RELATORIO';
 RAISE EXCEPTION 'legacy mirror accepted stage';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%RAA_STAGE_LEGACY_WRITER_FORBIDDEN%' THEN RAISE; END IF; END;
  -- General quarterly path retains creation and weight/scale.
 INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,periodos_ativos)
 VALUES(e,t,'00000000-0000-4000-8000-000000000070',ARRAY[1]) RETURNING id INTO pap;
 SET LOCAL ROLE authenticated;
 r:=public.lancar_notas_batch(e,t,'00000000-0000-4000-8000-000000000060',pap,1,'MAC',
  jsonb_build_array(jsonb_build_object('aluno_id','00000000-0000-4000-8000-000000000086','valor',12)),false);
 RESET ROLE;
 IF r->>'inserted' IS DISTINCT FROM '1' OR NOT EXISTS(SELECT 1 FROM public.avaliacoes a JOIN public.notas n ON n.avaliacao_id=a.id
  WHERE a.turma_disciplina_id=pap AND a.tipo='MAC' AND a.peso=1 AND a.nota_max=20 AND n.valor=12)
 THEN RAISE EXCEPTION 'quarterly batch regression %',r; END IF;
 -- Mixed legacy lot: first row is valid, second professional. The full
 -- transaction must roll back the preceding grade and row status.
 UPDATE public.virada_importacao_linhas SET linha=2 WHERE importacao_id='00000000-0000-4000-8000-000000000099';
 INSERT INTO public.virada_importacao_linhas(importacao_id,escola_id,linha,status,matricula_id,aluno_id,normalized_data)
 SELECT '00000000-0000-4000-8000-000000000099',e,1,'VALIDA',m,'00000000-0000-4000-8000-000000000086',
 jsonb_build_object('avaliacao_id',a.id,'nota',19) FROM public.avaliacoes a WHERE a.turma_disciplina_id=pap;
 BEGIN PERFORM public.aplicar_virada_importacao('00000000-0000-4000-8000-000000000099');
 RAISE EXCEPTION 'mixed batch applied'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%RAA_STAGE_IMPORT_NOT_SUPPORTED%' THEN RAISE; END IF; END;
 IF NOT EXISTS(SELECT 1 FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id WHERE a.turma_disciplina_id=pap AND n.valor=12)
 OR EXISTS(SELECT 1 FROM public.virada_importacao_linhas WHERE importacao_id='00000000-0000-4000-8000-000000000099' AND status<>'VALIDA')
 THEN RAISE EXCEPTION 'mixed import not atomic'; END IF;
 DELETE FROM public.virada_importacao_linhas WHERE importacao_id='00000000-0000-4000-8000-000000000099' AND linha=1;
 -- Exercise ordinary import using the same existing batch function.
 INSERT INTO public.virada_importacoes VALUES('00000000-0000-4000-8000-000000000088',e,2026,'APROVADO',NULL,NULL);
 INSERT INTO public.virada_importacao_linhas(importacao_id,escola_id,linha,status,matricula_id,aluno_id,normalized_data)
 SELECT '00000000-0000-4000-8000-000000000088',e,1,'VALIDA',m,'00000000-0000-4000-8000-000000000086',
 jsonb_build_object('avaliacao_id',a.id,'nota',13) FROM public.avaliacoes a WHERE a.turma_disciplina_id=pap;
 r:=public.aplicar_virada_importacao('00000000-0000-4000-8000-000000000088');
 IF r->>'status' IS DISTINCT FROM 'APLICADO' OR NOT EXISTS(SELECT 1 FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id WHERE a.turma_disciplina_id=pap AND n.valor=13)
 THEN RAISE EXCEPTION 'general import regression %',r; END IF;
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
 -- Concurrent scenarios need the original MAC and the pending synthetic import.
 -- The full default run continues through rollback, replacement and PAP.
 IF current_setting('fixture.professional_concurrency',true)='true' THEN RETURN; END IF;
 -- Existing staged reference kept the initial reconciliation blocked. Remove
 -- only the synthetic reference now to exercise a truly unused assessment.
 DELETE FROM public.virada_importacao_linhas WHERE importacao_id='00000000-0000-4000-8000-000000000099';
 -- Prove an audit failure rolls back deletion, snapshot and replacement.
 ALTER TABLE public.audit_logs ADD CONSTRAINT fixture_reject_reconciliation CHECK(action<>'RAA_STAGE_LEGACY_RECONCILED');
 BEGIN
  PERFORM public.raa_prepare_stage_v1(e,m,old_td,p);
  RAISE EXCEPTION 'audit failure did not abort';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM NOT LIKE '%fixture_reject_reconciliation%' THEN RAISE; END IF;
 END;
 IF (SELECT count(*) FROM public.avaliacoes WHERE turma_disciplina_id=old_td AND tipo='MAC')<>1
  OR (SELECT avaliacao_modelo_snapshot FROM public.turma_disciplinas WHERE id=old_td) IS NOT NULL
 THEN RAISE EXCEPTION 'reconciliation rollback failed'; END IF;
 ALTER TABLE public.audit_logs DROP CONSTRAINT fixture_reject_reconciliation;
 -- A forged caller-owned temp scope must not authorize DML.
 GRANT DELETE,SELECT ON public.avaliacoes TO authenticated;
 SET LOCAL ROLE authenticated;
 CREATE TEMP TABLE raa_stage_reconciliation_scope(escola_id uuid,offering_id uuid,assessment_id uuid);
 INSERT INTO raa_stage_reconciliation_scope SELECT e,old_td,id FROM public.avaliacoes WHERE turma_disciplina_id=old_td;
 BEGIN
  DELETE FROM public.avaliacoes WHERE turma_disciplina_id=old_td;
  RAISE EXCEPTION 'forged temp scope accepted';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM NOT LIKE '%RAA_STAGE_DELETE_REQUIRES_RECONCILIATION%' THEN RAISE; END IF;
 END;
 DROP TABLE raa_stage_reconciliation_scope;
 r:=public.raa_prepare_stage_v1(e,m,old_td,p);
 IF r->>'instrumentos_substituidos' IS DISTINCT FROM '1' OR r->>'instrumentos_criados' IS DISTINCT FROM '2'
 THEN RAISE EXCEPTION 'legacy replacement failed %',r; END IF;
 r:=public.raa_prepare_stage_v1(e,m,old_td,p);
 IF r->>'instrumentos_substituidos' IS DISTINCT FROM '0' OR r->>'instrumentos_criados' IS DISTINCT FROM '0'
 THEN RAISE EXCEPTION 'legacy retry not idempotent %',r; END IF;
 RESET ROLE;
 IF (SELECT count(*) FROM public.avaliacoes WHERE turma_disciplina_id=old_td)<>2
  OR EXISTS(SELECT 1 FROM public.avaliacoes WHERE turma_disciplina_id=old_td AND tipo='MAC')
  OR (SELECT count(*) FROM public.audit_logs WHERE action='RAA_STAGE_LEGACY_RECONCILED' AND entity_id=old_td::text
   AND jsonb_array_length(details->'instrumentos_anteriores')=1 AND jsonb_array_length(details->'instrumentos_novos')=2
   AND actor_id='00000000-0000-4000-8000-000000000011')<>1
 THEN RAISE EXCEPTION 'legacy evidence missing or audit duplicated'; END IF;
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
\if :{?raa_disposable_concurrency}
COMMIT;
\else
ROLLBACK;
\endif
SELECT 'RAA_PROFESSIONAL_MODEL_EXECUTION_FIXTURE_PASSED' AS marker;
