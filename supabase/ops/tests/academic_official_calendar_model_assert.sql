\set ON_ERROR_STOP on
-- Reuses the disposable PG17 fixture from academic_preferences_model_identity_assert.
-- Calendar, policy hashes and sessions below are SYNTHETIC, not legal/hosted evidence.
ALTER TABLE public.cursos ADD COLUMN curriculum_key text;
ALTER TABLE public.curso_curriculos ADD COLUMN curso_id uuid,ADD COLUMN classe_id uuid;
ALTER TABLE public.curso_matriz ADD COLUMN preset_subject_id uuid,ADD COLUMN periodos_ativos integer[];
ALTER TABLE public.anos_letivos ADD COLUMN data_inicio date,ADD COLUMN data_fim date;
ALTER TABLE public.calendario_templates ADD COLUMN subsistema text,ADD COLUMN calendario_canonico_ano integer,
 ADD COLUMN data_inicio date,ADD COLUMN data_fim date,ADD COLUMN versao_documento text;
ALTER TABLE public.calendario_templates ADD PRIMARY KEY(id);
ALTER TABLE public.school_education_offerings ADD COLUMN status text,ADD COLUMN curriculum_preset_id text,
 ADD COLUMN education_subsystem text,ADD COLUMN education_level text,ADD COLUMN calendar_profile_id uuid;
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,numero integer);
CREATE TABLE public.curriculum_preset_calendar_contract(preset_id text PRIMARY KEY,education_subsystem text,education_level text);
CREATE TABLE public.curriculum_preset_subjects(id uuid PRIMARY KEY,preset_id text,grade_level text,is_active boolean);
CREATE TABLE public.school_offering_med_year_profiles(escola_id uuid,offering_id uuid,ano_letivo_id uuid,calendar_profile_id uuid,PRIMARY KEY(offering_id,ano_letivo_id));
CREATE TABLE public.calendarios_oficiais_anos(ano_base integer PRIMARY KEY,estado text,data_inicio date,data_fim date,versao_documento text);
CREATE FUNCTION public.resolve_regime_academico_atributos(text,integer,integer,integer,text,text,text)
RETURNS jsonb LANGUAGE sql STABLE AS $fixture$
 SELECT jsonb_build_object('classe_num',$2,'escala',CASE WHEN $1='primario' THEN 'quantitativa_primario' ELSE 'quantitativa_secundario' END,
 'eh_classe_exame',$2 IN (6,9,12),'codigo_regime',CASE WHEN $2 IN (6,9,12) THEN $2::text||'_classe' ELSE 'transicao' END)
$fixture$;
UPDATE public.cursos SET curriculum_key='synthetic_regular' WHERE id=fid(11);
UPDATE public.curso_curriculos SET curso_id=fid(11),classe_id=fid(12) WHERE id=fid(13);
UPDATE public.anos_letivos SET data_inicio='2026-09-01',data_fim='2027-07-31' WHERE id=fid(2);
UPDATE public.calendario_templates SET subsistema='REGULAR_ADULTOS',calendario_canonico_ano=2026,
 data_inicio='2026-09-01',data_fim='2027-07-31',versao_documento='synthetic' WHERE id=fid(30);
INSERT INTO public.calendarios_oficiais_anos VALUES(2026,'PUBLICADO','2026-09-01','2027-07-31','synthetic');
INSERT INTO public.classes VALUES(fid(12),fid(1),fid(11),7);
INSERT INTO public.curriculum_preset_calendar_contract VALUES('synthetic_regular','REGULAR_ADULTOS','SECONDARY');
INSERT INTO public.school_education_offerings(id,escola_id,course_id,status,curriculum_preset_id,education_subsystem,education_level,calendar_profile_id)
 VALUES(fid(50),fid(1),fid(11),'active','synthetic_regular','REGULAR_ADULTOS','SECONDARY',fid(99));
INSERT INTO public.school_offering_med_year_profiles VALUES(fid(1),fid(50),fid(2),fid(30));
\ir ../candidates/academic_official_calendar_model_v1.sql
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',fid(17),'escola_id',fid(1),'session_id',fid(18))::text,true),set_config('fixture.live','yes',true);
DO $official$
DECLARE p jsonb; q jsonb; two jsonb:='[{"code":"MAC","peso":50},{"code":"NPT","peso":50}]';
 one jsonb:='[{"code":"MAC","peso":100}]'; frozen jsonb;
BEGIN
 SELECT avaliacao_modelo_snapshot INTO frozen FROM public.turma_disciplinas WHERE id=fid(6);
 BEGIN PERFORM internal.raa_offering_model_contract_v1(fid(1),fid(4));
  RAISE EXCEPTION 'missing certified policy fell back'; EXCEPTION WHEN check_violation THEN
   IF SQLERRM<>'RAA_OFFICIAL_POLICY_NOT_CERTIFIED' THEN RAISE; END IF; END;
 p:=jsonb_build_object('version',1,'tipo','trimestral','estado','resolvido','modelo_id',NULL,
   'componentes',two,'regras',jsonb_build_object('raa_profile','transition','raa_annex_sha256',repeat('a',64)),
   'formula',jsonb_build_object('raa_106_26_periods',jsonb_build_object('1',two,'2',two,'3',two)));
 INSERT INTO internal.raa_official_assessment_contracts VALUES(fid(30),'synthetic_regular',7,NULL,p,repeat('a',64),NULL);
 q:=internal.raa_offering_model_contract_v1(fid(1),fid(4));
 IF q->>'origem' IS DISTINCT FROM 'raa_official_calendar' OR q->'regras'->>'raa_calendar_profile_id' IS DISTINCT FROM fid(30)::text
 OR internal.raa_general_period_components_v1(q,3) IS DISTINCT FROM ARRAY['MAC','NPT']
 THEN RAISE EXCEPTION 'annual profile not authoritative'; END IF;
 -- Existing course-specific model configuration must not override official rules.
 UPDATE public.curso_matriz SET avaliacao_mode='custom',avaliacao_modelo_id=fid(41) WHERE id=fid(4);
 IF internal.raa_offering_model_contract_v1(fid(1),fid(4)) IS DISTINCT FROM q
 THEN RAISE EXCEPTION 'custom model overrode official contract'; END IF;
 BEGIN UPDATE internal.raa_official_assessment_contracts SET snapshot='{}';
  RAISE EXCEPTION 'official contract editable'; EXCEPTION WHEN check_violation THEN NULL; END;
 -- Exam requires exact subject evidence and an independently certified target.
 UPDATE public.classes SET numero=9 WHERE id=fid(12);
 BEGIN PERFORM internal.raa_offering_model_contract_v1(fid(1),fid(4));
  RAISE EXCEPTION 'exam subject was guessed'; EXCEPTION WHEN check_violation THEN
   IF SQLERRM<>'RAA_OFFICIAL_EXAM_SUBJECT_UNRESOLVED' THEN RAISE; END IF; END;
 INSERT INTO public.curriculum_preset_subjects VALUES(fid(51),'synthetic_regular','9ª Classe',true);
 UPDATE public.curso_matriz SET preset_subject_id=fid(51) WHERE id=fid(4);
 p:=jsonb_build_object('version',1,'tipo','trimestral','estado','resolvido','modelo_id',NULL,
   'componentes',two,'regras',jsonb_build_object('raa_profile','exam_class','raa_annex_sha256',repeat('a',64),
   'raa_exam_scope_sha256',repeat('b',64),'raa_exam_target','required','raa_exam_component_codes',jsonb_build_array('PROVA')),
   'formula',jsonb_build_object('raa_106_26_periods',jsonb_build_object('1',two,'2',two,'3',one)));
 INSERT INTO internal.raa_official_assessment_contracts VALUES(fid(30),'synthetic_regular',9,fid(51),p,repeat('a',64),repeat('b',64));
 q:=internal.raa_offering_model_contract_v1(fid(1),fid(4));
 IF q->'regras'->>'raa_exam_target' IS DISTINCT FROM 'required'
 OR internal.raa_general_period_components_v1(q,3) IS DISTINCT FROM ARRAY['MAC']
 THEN RAISE EXCEPTION 'exam contract incorrect'; END IF;
 BEGIN PERFORM internal.raa_official_model_for_matrix_v1(fid(100),fid(4));
  RAISE EXCEPTION 'cross tenant context allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.live','no',true);
 BEGIN PERFORM internal.raa_official_model_for_matrix_v1(fid(1),fid(4));
  RAISE EXCEPTION 'revoked session resolved policy'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.live','yes',true);
 IF has_function_privilege('anon','internal.raa_official_model_for_matrix_v1(uuid,uuid)','EXECUTE')
 OR has_table_privilege('authenticated','internal.raa_official_assessment_contracts','INSERT')
 OR has_table_privilege('service_role','internal.raa_official_assessment_contracts','INSERT')
 THEN RAISE EXCEPTION 'official authority exposed'; END IF;
 UPDATE public.curriculum_preset_calendar_contract SET education_subsystem='TECNICO_PROFISSIONAL' WHERE preset_id='synthetic_regular';
 IF internal.raa_official_model_for_matrix_v1(fid(1),fid(4)) IS NOT NULL
 THEN RAISE EXCEPTION 'general model applied to technical context'; END IF;
 IF (SELECT avaliacao_modelo_snapshot FROM public.turma_disciplinas WHERE id=fid(6)) IS DISTINCT FROM frozen
 THEN RAISE EXCEPTION 'existing offering snapshot mutated'; END IF;
END $official$;
ROLLBACK;
SELECT 'ACADEMIC_OFFICIAL_CALENDAR_MODEL_PASSED';
