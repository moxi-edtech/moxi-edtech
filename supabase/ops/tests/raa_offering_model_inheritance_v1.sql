\set ON_ERROR_STOP on
\ir raa_assessment_model_defaults_v1.sql
ALTER TABLE public.cursos ADD COLUMN curriculum_key text, ADD COLUMN tipo text;
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,numero int);
CREATE TABLE public.curriculum_preset_subjects(id uuid PRIMARY KEY,preset_id text,subject_type text,grade_level text,is_active boolean);
CREATE TABLE public.configuracoes_escola(escola_id uuid PRIMARY KEY,modelo_avaliacao text,avaliacao_config jsonb);
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,ano_letivo_id uuid,classe_id uuid,status text);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,classe_id uuid,disciplina_id uuid,curso_curriculo_id uuid,
 preset_subject_id uuid,avaliacao_mode text,avaliacao_modelo_id uuid,avaliacao_disciplina_id uuid,ativo boolean);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano int);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,classe_id uuid,ano_letivo_id uuid,session_id uuid,ano_letivo int);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,curso_matriz_id uuid,
 avaliacao_disciplina_id uuid,modelo_avaliacao_id uuid,periodos_ativos int[]);
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,tipo text,numero int);
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_disciplina_id uuid,periodo_letivo_id uuid,ano_letivo int,
 trimestre int,nome text,tipo text,peso numeric,nota_max numeric,UNIQUE(escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo));
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.raa_has_exact_school_role($1,$2) $$;
-- The actual descriptor has separate PostgreSQL regression tests. This fixture
-- deliberately models its narrow output rather than recreating its internals.
CREATE FUNCTION internal.raa_technical_preset_descriptor_v1(text,text,integer) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN $1='tec_construcao_civil' AND $3=13 THEN '{"modalidade_tecnica":"formacao_media_tecnica_regular"}'::jsonb
 WHEN left(coalesce($1,''),4)='tec_' OR $3=13 THEN '{"modalidade_tecnica":"por_confirmar"}'::jsonb ELSE NULL END
$$;
UPDATE public.cursos SET curriculum_key='tec_construcao_civil',tipo='tecnico' WHERE id='00000000-0000-4000-8000-000000000020';
INSERT INTO public.classes VALUES ('00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000010',13);
INSERT INTO public.curriculum_preset_subjects VALUES
 ('00000000-0000-4000-8000-000000000041','tec_construcao_civil','core','13ª Classe',true),
 ('00000000-0000-4000-8000-000000000042','tec_construcao_civil','estagio','13ª Classe',true);
INSERT INTO public.configuracoes_escola VALUES ('00000000-0000-4000-8000-000000000010','Trimestral','{"componentes":[{"code":"MAC","peso":100}]}');
INSERT INTO public.anos_letivos VALUES ('00000000-0000-4000-8000-000000000050','00000000-0000-4000-8000-000000000010',2026);
INSERT INTO public.curso_curriculos VALUES ('00000000-0000-4000-8000-000000000051','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000050','00000000-0000-4000-8000-000000000040','published');
INSERT INTO public.turmas VALUES ('00000000-0000-4000-8000-000000000052','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000050','00000000-0000-4000-8000-000000000050',2026);
INSERT INTO public.periodos_letivos VALUES ('00000000-0000-4000-8000-000000000053','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000050','TRIMESTRE',1);
INSERT INTO public.disciplinas_catalogo VALUES
 ('00000000-0000-4000-8000-000000000060','00000000-0000-4000-8000-000000000010'),
 ('00000000-0000-4000-8000-000000000061','00000000-0000-4000-8000-000000000010'),
 ('00000000-0000-4000-8000-000000000062','00000000-0000-4000-8000-000000000010');
INSERT INTO public.curso_matriz
SELECT ('00000000-0000-4000-8000-00000000007'||v.i)::uuid,'00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000040',
 ('00000000-0000-4000-8000-00000000006'||v.i)::uuid,'00000000-0000-4000-8000-000000000051',
 CASE WHEN v.i<2 THEN ('00000000-0000-4000-8000-00000000004'||(v.i+1))::uuid ELSE NULL END,
 'inherit_school',NULL,NULL,true FROM generate_series(0,2) v(i);
-- Legacy stage with a quarterly binding and already created instrument.
INSERT INTO public.turma_disciplinas VALUES ('00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000052','00000000-0000-4000-8000-000000000071','00000000-0000-4000-8000-000000000061','00000000-0000-4000-8000-000000000030',ARRAY[1]);
INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
 VALUES('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000053',2026,1,'MAC','MAC',1,20);
\ir ../../migration_candidates/raa_offering_model_inheritance_v1.sql
CREATE TRIGGER trg_turma_disciplinas_assessment_identity BEFORE INSERT OR UPDATE OF curso_matriz_id,avaliacao_disciplina_id ON public.turma_disciplinas
 FOR EACH ROW EXECUTE FUNCTION public.klasse_resolver_avaliacao_turma_disciplina_v1();
BEGIN;
ALTER TABLE public.modelos_avaliacao DROP CONSTRAINT raa_typed_model_default_activation_gate_v1;
DO $$
DECLARE e uuid:='00000000-0000-4000-8000-000000000010'; c uuid:='00000000-0000-4000-8000-000000000020';
 y uuid:='00000000-0000-4000-8000-000000000050'; t uuid:='00000000-0000-4000-8000-000000000052';
 qm uuid:='00000000-0000-4000-8000-000000000070'; sm uuid:='00000000-0000-4000-8000-000000000071';
 um uuid:='00000000-0000-4000-8000-000000000072'; qd uuid; sd uuid; ud uuid; qmodel uuid; snap jsonb;
BEGIN
 -- Without a professional default do not use the quarterly school model.
 snap:=internal.raa_offering_model_contract_v1(e,sm);
 IF snap->>'estado' IS DISTINCT FROM 'pendente_modelo' OR snap->>'tipo' IS DISTINCT FROM 'estagio' OR snap->>'modelo_id' IS NOT NULL THEN RAISE EXCEPTION 'stage fell back %',snap; END IF;
 PERFORM public.raa_set_model_default_v1(e,NULL,'estagio','00000000-0000-4000-8000-000000000031');
 PERFORM public.raa_set_model_default_v1(e,NULL,'pap','00000000-0000-4000-8000-000000000032');
 qmodel:=public.raa_set_model_default_v1(e,c,'trimestral','00000000-0000-4000-8000-000000000030');
 UPDATE public.modelos_avaliacao SET formula='{"tipo":"course"}' WHERE id=qmodel;
 INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,periodos_ativos) VALUES(e,t,qm,ARRAY[1]) RETURNING id INTO qd;
 -- Separate future offering (same curriculum but another class group).
 INSERT INTO public.turmas SELECT '00000000-0000-4000-8000-000000000054',escola_id,curso_id,classe_id,ano_letivo_id,session_id,ano_letivo FROM public.turmas WHERE id=t;
 INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,periodos_ativos) VALUES(e,'00000000-0000-4000-8000-000000000054',sm,ARRAY[1]) RETURNING id INTO sd;
 INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,periodos_ativos) VALUES(e,t,um,ARRAY[1]) RETURNING id INTO ud;
 IF (SELECT avaliacao_modelo_snapshot->>'origem' FROM public.turma_disciplinas WHERE id=qd) IS DISTINCT FROM 'curso'
 OR (SELECT avaliacao_modelo_snapshot->>'tipo' FROM public.turma_disciplinas WHERE id=sd) IS DISTINCT FROM 'estagio'
 OR (SELECT avaliacao_modelo_snapshot->>'origem' FROM public.turma_disciplinas WHERE id=sd) IS DISTINCT FROM 'escola'
 OR (SELECT avaliacao_modelo_snapshot->>'estado' FROM public.turma_disciplinas WHERE id=ud) IS DISTINCT FROM 'pendente_vinculo'
 THEN RAISE EXCEPTION 'wrong typed inheritance'; END IF;
 UPDATE public.modelos_avaliacao SET formula='{"tipo":"changed"}' WHERE id=qmodel;
 IF (SELECT avaliacao_modelo_snapshot#>>'{formula,tipo}' FROM public.turma_disciplinas WHERE id=qd) IS DISTINCT FROM 'course'
 THEN RAISE EXCEPTION 'snapshot changed with default'; END IF;
 BEGIN UPDATE public.turma_disciplinas SET avaliacao_modelo_snapshot='{}' WHERE id=qd;
 RAISE EXCEPTION 'snapshot rewritten'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%IMMUTABLE%' THEN RAISE; END IF; END;
 IF public.curriculo_create_avaliacoes_for_turmas(e,c,y,NULL)<>3 THEN RAISE EXCEPTION 'unexpected generated instruments'; END IF;
 IF public.curriculo_create_avaliacoes_for_turmas(e,c,y,NULL)<>0 THEN RAISE EXCEPTION 'generation not idempotent'; END IF;
 IF (SELECT count(*) FROM public.avaliacoes WHERE turma_disciplina_id='00000000-0000-4000-8000-000000000080')<>1
 OR (SELECT modelo_avaliacao_id FROM public.turma_disciplinas WHERE id='00000000-0000-4000-8000-000000000080') IS DISTINCT FROM '00000000-0000-4000-8000-000000000030'::uuid
 OR EXISTS(SELECT 1 FROM public.avaliacoes WHERE turma_disciplina_id IN(sd,ud))
 THEN RAISE EXCEPTION 'legacy evidence changed or professional trimester generated'; END IF;
END $$;
ROLLBACK;
SELECT 'RAA_OFFERING_MODEL_INHERITANCE_FIXTURE_PASSED' AS marker;
