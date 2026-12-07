\set ON_ERROR_STOP on
-- Reuse the existing disposable documentary fixture, its real guard and tests.
\ir raa_documentary_ratification_publication_v1.sql
ALTER TABLE public.exame_resultados ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE public.exame_sessoes ADD CONSTRAINT exame_sessoes_tipo_check CHECK(tipo IN ('exame_nacional','recurso','extraordinario'));
ALTER TABLE public.exame_componentes ADD CONSTRAINT exame_componentes_codigo_check CHECK(codigo IN ('escrita','oral','pratica'));
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,session_id uuid,curso_id uuid,classe_id uuid);
CREATE TABLE public.curriculum_preset_subjects(id uuid PRIMARY KEY,preset_id text,grade_level text,subject_type text,is_active boolean);
ALTER TABLE public.curso_matriz ADD COLUMN preset_subject_id uuid;
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY,escola_id uuid,turma_disciplina_id uuid,ano_letivo integer,nota_max numeric);
CREATE TABLE public.notas(id uuid PRIMARY KEY,escola_id uuid,avaliacao_id uuid,matricula_id uuid,valor numeric,is_isento boolean,UNIQUE(matricula_id,avaliacao_id));
CREATE OR REPLACE FUNCTION public.resolve_regime_academico(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN $1='00000000-0000-4000-8000-000000000081'::uuid
 THEN '{"modalidade_tecnica":"formacao_media_tecnica_regular","curriculum_key":"tec_construcao_civil","classe_num":13,"etapa_terminal":true,"politica_academica":"pendente_homologacao_tecnica","escala":"quantitativa_secundario"}'::jsonb
 ELSE '{"escala":"quantitativa_secundario","eh_classe_exame":false}'::jsonb END
$$;
CREATE TABLE public.assessment_policy_versions(id uuid PRIMARY KEY,key text,version text,education_level text,regulatory_profile text,source_reference text,source_document_id uuid,effective_from date,effective_until date,status text);
INSERT INTO public.assessment_policy_versions VALUES ('00000000-0000-4000-8000-000000000097','raa.pap.formacao_media_tecnica','fixture-v1','secundario','formacao_media_tecnica_regular','Política sintética de teste','00000000-0000-4000-8000-000000000096',(now() AT TIME ZONE 'Africa/Luanda')::date-10,(now() AT TIME ZONE 'Africa/Luanda')::date+10,'approved');
\ir ../../migration_candidates/raa_professional_assessment_v1.sql
INSERT INTO public.turmas VALUES ('00000000-0000-4000-8000-000000000081','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000040');
UPDATE public.cursos SET curriculum_key='tec_construcao_civil';
UPDATE public.classes SET numero=13,nome='13.ª Classe';
UPDATE public.curso_curriculos SET ano_letivo_id='00000000-0000-4000-8000-000000000031';
INSERT INTO public.curriculum_preset_subjects VALUES ('00000000-0000-4000-8000-000000000044','tec_construcao_civil','13ª Classe','estagio',true);
UPDATE public.curso_matriz SET preset_subject_id='00000000-0000-4000-8000-000000000044';
INSERT INTO public.curriculum_preset_subjects VALUES ('00000000-0000-4000-8000-000000000047','tec_construcao_civil','13ª Classe','projeto',true);
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,ativo,preset_subject_id)
SELECT '00000000-0000-4000-8000-000000000048',escola_id,curso_id,classe_id,'00000000-0000-4000-8000-000000000049',curso_curriculo_id,true,'00000000-0000-4000-8000-000000000047'
FROM public.curso_matriz WHERE id='00000000-0000-4000-8000-000000000043';
INSERT INTO public.avaliacoes VALUES ('00000000-0000-4000-8000-000000000045','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000082',2026,20);
INSERT INTO public.notas VALUES ('00000000-0000-4000-8000-000000000046','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000045','00000000-0000-4000-8000-000000000080',0,false);
INSERT INTO storage.objects(id,bucket_id,name,version,metadata)
 VALUES('00000000-0000-4000-8000-000000000099','archive-retention',
 '00000000-0000-4000-8000-000000000010/raa-professional/v1/00000000-0000-4000-8000-000000000080/00000000-0000-4000-8000-000000000098/acta/'||repeat('b',64),'v1','{"mimetype":"application/pdf"}');
DO $$
DECLARE e uuid:='00000000-0000-4000-8000-000000000010'; m uuid:='00000000-0000-4000-8000-000000000080'; s uuid:='00000000-0000-4000-8000-000000000098'; o uuid:='00000000-0000-4000-8000-000000000099'; r jsonb;
BEGIN
 r:=internal.raa_professional_curricular_review_v1(e,m);
 IF r#>>'{componentes,0,tipo}' IS DISTINCT FROM 'estagio' OR r#>>'{componentes,0,notas_registadas}' IS DISTINCT FROM '1'
 OR r->>'autoriza_conclusao' IS DISTINCT FROM 'false' OR r#>>'{componentes,1,estado}' IS DISTINCT FROM 'sem_vinculo'
 OR r->>'vinculos_por_reconciliar' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'curricular review mismatch %',r; END IF;
 SET LOCAL ROLE authenticated;
 r:=public.raa_professional_balcao_status_v1(e,m);
 IF r#>>'{pap,estado}' IS DISTINCT FROM 'aguarda_activacao' OR r#>>'{pap,activacao_bloqueada}' IS DISTINCT FROM 'true'
 OR r->>'vinculos_por_reconciliar' IS DISTINCT FROM '1'
 THEN RAISE EXCEPTION 'professional summary mismatch %',r; END IF;
 BEGIN
 PERFORM public.raa_professional_balcao_status_v1('00000000-0000-4000-8000-000000000099',m);
 RAISE EXCEPTION 'foreign professional summary accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 UPDATE public.notas SET is_isento=true;
 r:=internal.raa_professional_curricular_review_v1(e,m);
 IF r#>>'{componentes,0,estado}' IS DISTINCT FROM 'pendente_registos' THEN RAISE EXCEPTION 'exemption treated as evidence %',r; END IF;
 UPDATE public.notas SET is_isento=false;
 BEGIN
 PERFORM internal.raa_publish_pap_act_v1(e,m,s,o,'v1',repeat('b',64),'Acta PAP 001',(now() AT TIME ZONE 'Africa/Luanda')::date-2,'aprovado',15);
 RAISE EXCEPTION 'hard activation gate bypassed';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%raa_pap_activation_gate_v1%' THEN RAISE; END IF; END;
 IF has_function_privilege('authenticated','internal.raa_publish_pap_act_v1(uuid,uuid,uuid,uuid,text,text,text,date,text,numeric)','EXECUTE')
 THEN RAISE EXCEPTION 'unhomologated writer exposed'; END IF;
END $$;
BEGIN;
ALTER TABLE public.exame_sessoes DROP CONSTRAINT raa_pap_activation_gate_v1;
ALTER TABLE public.exame_resultados DROP CONSTRAINT raa_pap_result_activation_gate_v1;
DO $$
DECLARE e uuid:='00000000-0000-4000-8000-000000000010'; m uuid:='00000000-0000-4000-8000-000000000080'; s uuid:='00000000-0000-4000-8000-000000000098'; o uuid:='00000000-0000-4000-8000-000000000099'; r jsonb;
BEGIN
 UPDATE public.assessment_policy_versions SET status='draft';
 BEGIN PERFORM internal.raa_publish_pap_act_v1(e,m,s,o,'v1',repeat('b',64),'Acta PAP 001',(now() AT TIME ZONE 'Africa/Luanda')::date-2,'aprovado',15);
 RAISE EXCEPTION 'draft policy accepted'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%POLICY_NOT_APPROVED%' THEN RAISE; END IF; END;
 UPDATE public.assessment_policy_versions SET status='approved',effective_until=(now() AT TIME ZONE 'Africa/Luanda')::date-3;
 BEGIN PERFORM internal.raa_publish_pap_act_v1(e,m,s,o,'v1',repeat('b',64),'Acta PAP 001',(now() AT TIME ZONE 'Africa/Luanda')::date-2,'aprovado',15);
 RAISE EXCEPTION 'expired policy accepted'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%POLICY_NOT_APPROVED%' THEN RAISE; END IF; END;
 UPDATE public.assessment_policy_versions SET effective_until=(now() AT TIME ZONE 'Africa/Luanda')::date+10;
 -- A school cannot choose a version when two approved policies overlap.
 INSERT INTO public.assessment_policy_versions SELECT '00000000-0000-4000-8000-000000000095',key,'fixture-v2',education_level,regulatory_profile,source_reference,source_document_id,effective_from,effective_until,status FROM public.assessment_policy_versions;
 BEGIN PERFORM internal.raa_publish_pap_act_v1(e,m,s,o,'v1',repeat('b',64),'Acta PAP 001',(now() AT TIME ZONE 'Africa/Luanda')::date-2,'aprovado',15);
 RAISE EXCEPTION 'ambiguous policy accepted'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%POLICY_NOT_APPROVED%' THEN RAISE; END IF; END;
 DELETE FROM public.assessment_policy_versions WHERE version='fixture-v2';
 BEGIN PERFORM internal.raa_publish_pap_act_v1(e,m,s,o,'v1',repeat('b',64),'Acta PAP 001',(now() AT TIME ZONE 'Africa/Luanda')::date+1,'aprovado',15);
 RAISE EXCEPTION 'future act accepted'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%ACT_DATE_INVALID%' THEN RAISE; END IF; END;

 BEGIN PERFORM internal.raa_publish_pap_act_v1(e,m,s,o,'wrong',repeat('b',64),'Acta PAP 001',(now() AT TIME ZONE 'Africa/Luanda')::date-2,'aprovado',15);
 RAISE EXCEPTION 'changed version accepted'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%ARCHIVE_MISMATCH%' THEN RAISE; END IF; END;
 r:=internal.raa_publish_pap_act_v1(e,m,s,o,'v1',repeat('b',64),'Acta PAP 001',(now() AT TIME ZONE 'Africa/Luanda')::date-2,'aprovado',15);
 IF r->>'estado' IS DISTINCT FROM 'publicada' OR r->>'autoriza_conclusao' IS DISTINCT FROM 'false' OR NOT EXISTS(SELECT 1 FROM public.exame_sessoes WHERE id=s AND data_inicio=(now() AT TIME ZONE 'Africa/Luanda')::date-2 AND pap_policy_version_id='00000000-0000-4000-8000-000000000097') THEN RAISE EXCEPTION 'publication mismatch %',r; END IF;
 r:=internal.raa_publish_pap_act_v1(e,m,s,o,'v1',repeat('b',64),'Acta PAP 001',(now() AT TIME ZONE 'Africa/Luanda')::date-2,'aprovado',15);
 IF r->>'reused' IS DISTINCT FROM 'true' OR (SELECT count(*) FROM public.exame_resultados WHERE alvo_pap)<>1 THEN RAISE EXCEPTION 'retry duplicate'; END IF;
 BEGIN PERFORM internal.raa_publish_pap_act_v1(e,m,s,o,'v1',repeat('b',64),'Acta PAP 001',(now() AT TIME ZONE 'Africa/Luanda')::date-2,'aprovado',16);
 RAISE EXCEPTION 'altered act score accepted'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%FORMAL_CORRECTION_REQUIRED%' THEN RAISE; END IF; END;
 BEGIN DELETE FROM public.exame_resultados WHERE alvo_pap; RAISE EXCEPTION 'published result deleted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN UPDATE public.exame_sessoes SET pap_acta='{}' WHERE id=s; RAISE EXCEPTION 'published act overwritten'; EXCEPTION WHEN check_violation THEN NULL; END;
 IF (SELECT valor FROM public.notas) IS DISTINCT FROM 0 OR (SELECT nota FROM public.fixture_percurso) IS DISTINCT FROM 8
 OR EXISTS(SELECT 1 FROM public.dependencias_academicas_transicao)
 THEN RAISE EXCEPTION 'PAP modified curricular result or dependency'; END IF;
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.exame_sessoes WHERE tipo='pap') OR EXISTS(SELECT 1 FROM public.exame_resultados WHERE alvo_pap)
 OR EXISTS(SELECT 1 FROM public.exame_componentes WHERE codigo='classificacao_juri') THEN RAISE EXCEPTION 'PAP exposed in regular portals'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'RAA_PROFESSIONAL_ASSESSMENT_FIXTURE_PASSED' AS marker;
