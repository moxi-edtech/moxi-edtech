\set ON_ERROR_STOP on
-- Disposable PG17: exercise actual installer, group resolver, generator,
-- atomic publish wrapper and clone in the same schema. The low-level publish
-- validator and authenticated identity remain synthetic in the base fixture.
\ir curricular_cohort_resolution_v1.sql
ALTER TABLE public.anos_letivos ADD COLUMN created_at timestamptz DEFAULT now();
ALTER TABLE public.curso_curriculos ALTER COLUMN id SET DEFAULT gen_random_uuid(), ADD COLUMN created_by uuid;
ALTER TABLE public.curso_matriz ALTER COLUMN id SET DEFAULT gen_random_uuid(), ADD COLUMN preset_subject_id uuid,
 ADD COLUMN carga_horaria integer, ADD COLUMN obrigatoria boolean DEFAULT true,
 ADD COLUMN status_completude text, ADD COLUMN status_horario text, ADD COLUMN status_avaliacao text, ADD COLUMN modelo_excecao_id uuid,
 ADD UNIQUE(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id);
ALTER TABLE public.turmas ALTER COLUMN id SET DEFAULT gen_random_uuid(),
 ADD COLUMN nome text, ADD COLUMN turno text, ADD COLUMN capacidade_maxima integer,
 ADD UNIQUE(escola_id,curso_id,classe_id,ano_letivo,nome,turno);
CREATE FUNCTION public.fixture_turma_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.session_id:=NEW.ano_letivo_id; RETURN NEW; END $$;
CREATE TRIGGER fixture_turma_session BEFORE INSERT ON public.turmas FOR EACH ROW EXECUTE FUNCTION public.fixture_turma_session();
CREATE TABLE public.cursos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,nome text,tipo text,codigo text,course_code text,curriculum_key text,status_aprovacao text,is_custom boolean,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),UNIQUE(escola_id,codigo));
CREATE TABLE public.classes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,curso_id uuid,nome text,ano_letivo_id uuid,numero integer,ordem integer,UNIQUE(escola_id,curso_id,nome));
CREATE TABLE public.curriculum_presets(id text PRIMARY KEY,course_code text,name text,category text);
CREATE TABLE public.curriculum_preset_subjects(id uuid PRIMARY KEY,preset_id text,grade_level text,name text,weekly_hours numeric,conta_para_media_med boolean,is_active boolean);
CREATE TABLE public.school_subjects(escola_id uuid,preset_subject_id uuid,custom_name text,custom_weekly_hours numeric,conta_para_media_med boolean,is_active boolean);
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,nome text,aplica_modelo_avaliacao_id uuid);
CREATE TABLE public.audit_logs(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,escola_id uuid,actor_id uuid,action text,entity text,portal text,details jsonb,created_at timestamptz DEFAULT now());
GRANT INSERT,SELECT ON public.audit_logs TO authenticated;
CREATE TABLE public.onboarding_requests(id uuid PRIMARY KEY,escola_id uuid,status text,ano_letivo text,curriculum_preset text,financeiro jsonb);
CREATE FUNCTION public.lock_curriculo_install(p_escola_id uuid,p_preset_key text,p_ano_letivo_id uuid) RETURNS void LANGUAGE sql AS $$
 SELECT pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||p_preset_key||':'||p_ano_letivo_id::text,0)) $$;
CREATE FUNCTION public.klasse_class_number_from_name_v1(p_nome text) RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT substring(p_nome from '^[0-9]+')::integer $$;
CREATE FUNCTION public.curriculo_backfill_matriz_from_preset(uuid,uuid) RETURNS integer LANGUAGE sql AS $$ SELECT 0 $$;
GRANT SELECT,UPDATE ON public.cursos,public.classes TO authenticated;
\ir ../../migration_candidates/curriculum_template_first_atomic.sql
\ir ../../migration_candidates/curricular_cohort_generation_v1.sql
\ir ../../migration_candidates/curricular_cohort_rollover_v1.sql

-- The duplication endpoint uses the same offering hydration in an atomic batch.
ALTER TABLE public.turmas ADD COLUMN turma_codigo text, ADD COLUMN letra text,
 ADD COLUMN is_classe_exame boolean DEFAULT false, ADD COLUMN regime_docencia text DEFAULT 'pluridocencia',
 ADD COLUMN tempo_lectivo_minutos integer;
\ir ../../migration_candidates/curricular_turma_personalizada_v1.sql
\ir ../../migration_candidates/curricular_turma_personalizada_guard_v1.sql
\ir ../../migration_candidates/curricular_turma_personalizada_confirmar_v1.sql
ALTER TABLE public.turma_disciplinas ADD COLUMN avaliacao_modelo_snapshot jsonb;
CREATE FUNCTION internal.raa_offering_assessment_type_v1(uuid,uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'trimestral'::text $$;
\ir ../../migration_candidates/curricular_turma_personalizada_avaliacoes_v1.sql
\ir ../../migration_candidates/curricular_cohort_duplication_v1.sql

INSERT INTO public.curriculum_presets VALUES('fixture_cohort','TST','Synthetic model','ESG_PUNIV');
INSERT INTO public.curriculum_preset_subjects VALUES
(aid(810),'fixture_cohort','10ª Classe','Inglês',3,true,true),
(aid(811),'fixture_cohort','10ª Classe','Francês',3,true,true),
(aid(812),'fixture_cohort','10ª Classe','Matemática',4,true,true),
(aid(813),'fixture_cohort','10ª Classe','Facultativa',2,false,true);
INSERT INTO public.anos_letivos VALUES(aid(814),aid(1),2027,false,now());
INSERT INTO public.disciplinas_catalogo(id,escola_id,nome) VALUES(aid(981),aid(1),'Disciplina histórica fora da matriz');
BEGIN;
SELECT set_config('app.school',aid(1)::text,true),set_config('app.uid',aid(1000)::text,true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
 r jsonb; c uuid; cl uuid; en uuid; fr uuid; math uuid; elective uuid; a uuid; b uuid; draft uuid; pub uuid; p record;
 options jsonb:=jsonb_build_object('subjectOptionsByPresetId',jsonb_build_object(
 aid(810)::text,jsonb_build_object('classification','optativa','group','lingua'),
 aid(811)::text,jsonb_build_object('classification','optativa','group','lingua'),
 aid(813)::text,jsonb_build_object('classification','optativa')));
BEGIN
 r:=public.curriculo_install_orchestrated(aid(1),'fixture_cohort',aid(10),true,false,NULL,options,NULL);
 IF NOT (r->>'ok')::boolean THEN RAISE EXCEPTION 'INSTALL_FAILED %',r; END IF;
 c:=(r->'applied'->>'curso_id')::uuid;
 SELECT id INTO cl FROM public.classes WHERE curso_id=c AND escola_id=aid(1);
 SELECT disciplina_id INTO en FROM public.curso_matriz WHERE curso_id=c AND preset_subject_id=aid(810);
 SELECT disciplina_id INTO fr FROM public.curso_matriz WHERE curso_id=c AND preset_subject_id=aid(811);
 IF (SELECT count(*) FROM public.curso_matriz WHERE curso_id=c AND grupo_opcao_turma='lingua' AND classificacao='optativa' AND NOT obrigatoria)<>2
 OR (SELECT count(*) FROM public.curso_matriz WHERE curso_id=c AND preset_subject_id=aid(813) AND grupo_opcao_turma IS NULL AND NOT obrigatoria)<>1
 THEN RAISE EXCEPTION 'INSTALL_GROUP_METADATA_LOST'; END IF;
 BEGIN
  PERFORM public.gerar_turmas_from_curriculo(aid(1),c,2026,jsonb_build_object('turmas',jsonb_build_array(jsonb_build_object('classeId',cl,'turno','M'))),'fixture-invalid');
  RAISE EXCEPTION 'MISSING_CHOICE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' THEN RAISE; END IF;
 END;
 options:=jsonb_build_object('turmas',jsonb_build_array(
  jsonb_build_object('classeId',cl,'turno','M','opcoes_curriculares_turma',jsonb_build_object('lingua',en)),
  jsonb_build_object('classeId',cl,'turno','M','opcoes_curriculares_turma',jsonb_build_object('lingua',fr))));
 r:=public.gerar_turmas_from_curriculo(aid(1),c,2026,options,'fixture-valid');
 IF (r->>'turmas_criadas')::int<>2 OR (r->>'turma_disciplinas_criadas')::int<>6 THEN RAISE EXCEPTION 'GENERATION_FAILED %',r; END IF;
 a:=(r->'turmas'->0->>'id')::uuid; b:=(r->'turmas'->1->>'id')::uuid;
 IF EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id
 WHERE (td.turma_id=a AND cm.disciplina_id=fr) OR (td.turma_id=b AND cm.disciplina_id=en))
 THEN RAISE EXCEPTION 'GENERATOR_MIXED_COHORT'; END IF;
 IF public.gerar_turmas_from_curriculo(aid(1),c,2026,options,'fixture-valid') IS DISTINCT FROM r THEN RAISE EXCEPTION 'GENERATOR_RETRY_CHANGED'; END IF;

 -- Published identity: refusal is atomic; no conflicting live intent persists.
 SELECT id INTO pub FROM public.curso_curriculos
  WHERE escola_id=aid(1) AND curso_id=c AND ano_letivo_id=aid(10)
    AND status='published' AND (classe_id IS NULL OR classe_id=cl);
 BEGIN
  PERFORM public.curriculo_set_turma_cohort_choice(aid(1),a,pub,jsonb_build_object('lingua',fr));
  RAISE EXCEPTION 'PUBLISHED_DIVERGENT_CHOICE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED' THEN RAISE; END IF;
 END;
 IF (SELECT opcoes_curriculares_turma->>'lingua' FROM public.turmas WHERE id=a)<>en::text
 THEN RAISE EXCEPTION 'PUBLISHED_DIVERGENT_CHOICE_PARTIAL'; END IF;
 r:=public.curriculo_set_turma_cohort_choice(aid(1),a,pub,jsonb_build_object('lingua',en));
 IF (r->>'requires_review')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'PUBLISHED_RESTORE_FLAGGED %',r; END IF;
 r:=public.curriculo_sync_published_offerings(aid(1),c,aid(10),cl);
 IF (r->>'updated')::int<>0 OR (r->>'inserted')::int<>0
   OR (SELECT opcoes_curriculares_turma->>'lingua' FROM public.turmas WHERE id=a)<>en::text
 THEN RAISE EXCEPTION 'PUBLISHED_RESTORE_NOT_IDEMPOTENT %',r; END IF;

 -- Copy both alternatives, check exact offerings and no teacher assignments.
 -- Roll back this subtransaction so the existing concurrency fixture stays unchanged.
 BEGIN
  DECLARE dup jsonb; ta uuid; tb uuid;
  BEGIN
   UPDATE public.turma_disciplinas SET carga_horaria_semanal=7, entra_no_horario=false
     WHERE escola_id=aid(1) AND turma_id=a AND curso_matriz_id IN
     (SELECT id FROM public.curso_matriz WHERE escola_id=aid(1) AND disciplina_id=en);
   dup:=public.duplicar_turmas_selectivas_v1(aid(1),aid(10),jsonb_build_array(
      jsonb_build_object('origem_id',a,'nome','Copy A','codigo','COPY-A','letra','C'),
      jsonb_build_object('origem_id',b,'nome','Copy B','codigo','COPY-B','letra','D')));
   IF (dup->>'total')::int<>2 THEN RAISE EXCEPTION 'DUPLICATION_COUNT_WRONG'; END IF;
   SELECT id INTO ta FROM public.turmas WHERE nome='Copy A';
   SELECT id INTO tb FROM public.turmas WHERE nome='Copy B';
   IF (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id IN(ta,tb))<>6
     OR EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id
       WHERE (td.turma_id=ta AND cm.disciplina_id=fr) OR (td.turma_id=tb AND cm.disciplina_id=en)
         OR (td.turma_id IN(ta,tb) AND td.professor_id IS NOT NULL))
   THEN RAISE EXCEPTION 'DUPLICATION_OFFERINGS_WRONG'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id
       WHERE td.escola_id=aid(1) AND td.turma_id=ta AND cm.disciplina_id=en
         AND td.carga_horaria_semanal=7 AND td.entra_no_horario=false)
     OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id
       WHERE td.escola_id=aid(1) AND td.turma_id=a AND cm.disciplina_id=en
         AND td.carga_horaria_semanal=7 AND td.entra_no_horario=false)
   THEN RAISE EXCEPTION 'DUPLICATION_CUSTOM_ADJUSTMENT_LOST_OR_SOURCE_CHANGED'; END IF;
   -- The same standalone offering is copied only after authorised explicit marking.
   BEGIN
    INSERT INTO public.curso_curriculos(id,escola_id,curso_id,ano_letivo_id,classe_id,version,status)
      VALUES(aid(980),aid(1),c,aid(10),cl,98,'draft');
    INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,obrigatoria,ativo,grupo_opcao_turma)
      VALUES(aid(982),aid(1),c,cl,aid(981),aid(980),false,true,NULL);
    UPDATE public.curso_curriculos SET status='archived' WHERE id=aid(980);
    INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,entra_no_horario,personalizada_turma)
      VALUES(aid(1),a,aid(982),aid(1000),5,false,false);
    INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,personalizada_turma)
      VALUES(aid(1),b,aid(982),false);
    BEGIN
      PERFORM set_config('app.uid',aid(9999)::text,true);
      UPDATE public.turma_disciplinas SET personalizada_turma=true
        WHERE escola_id=aid(1) AND turma_id=b AND curso_matriz_id=aid(982);
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('app.uid',aid(1000)::text,true);
    IF EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=aid(1) AND turma_id=b
      AND curso_matriz_id=aid(982) AND personalizada_turma)
    THEN RAISE EXCEPTION 'CUSTOM_MARK_UNAUTHORISED'; END IF;
    SELECT public.confirmar_oferta_personalizada_v1(aid(1),a,td.id) INTO r
      FROM public.turma_disciplinas td WHERE td.escola_id=aid(1) AND td.turma_id=a AND td.curso_matriz_id=aid(982);
    IF NOT (r->>'ok')::boolean OR (r->>'reused')::boolean THEN RAISE EXCEPTION 'CUSTOM_CONFIRM_FAILED'; END IF;
    SELECT public.confirmar_oferta_personalizada_v1(aid(1),a,td.id) INTO r
      FROM public.turma_disciplinas td WHERE td.escola_id=aid(1) AND td.turma_id=a AND td.curso_matriz_id=aid(982);
    IF NOT (r->>'reused')::boolean THEN RAISE EXCEPTION 'CUSTOM_CONFIRM_NOT_IDEMPOTENT'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE escola_id=aid(1) AND action='TURMA_OFERTA_PERSONALIZADA'
      AND details->>'turma_id'=a::text) THEN RAISE EXCEPTION 'CUSTOM_MARK_AUDIT_MISSING'; END IF;
    BEGIN
      PERFORM set_config('app.denied_turma',b::text,true);
      PERFORM public.confirmar_oferta_personalizada_v1(aid(1),b,td.id)
        FROM public.turma_disciplinas td WHERE td.escola_id=aid(1) AND td.turma_id=b AND td.curso_matriz_id=aid(982);
      RAISE EXCEPTION 'CUSTOM_CONFIRM_POLO_BYPASS';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    dup:=public.duplicar_turmas_selectivas_v1(aid(1),aid(10),jsonb_build_array(
      jsonb_build_object('origem_id',a,'nome','Copy Custom','codigo','COPY-CUSTOM','letra','H')));
    IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td
      WHERE td.escola_id=aid(1) AND td.turma_id=(dup->'turmas'->0->>'id')::uuid
        AND td.curso_matriz_id=aid(982) AND td.personalizada_turma AND td.professor_id IS NULL
        AND td.carga_horaria_semanal=5 AND td.entra_no_horario=false)
    THEN RAISE EXCEPTION 'CUSTOM_OFFER_NOT_COPIED'; END IF;
    PERFORM public.curriculo_create_avaliacoes_for_turmas(aid(1),c,aid(10),cl);
    IF (SELECT count(*) FROM public.avaliacoes av JOIN public.turma_disciplinas td ON td.id=av.turma_disciplina_id
      WHERE td.escola_id=aid(1) AND td.turma_id=(dup->'turmas'->0->>'id')::uuid AND td.curso_matriz_id=aid(982))<>9
    THEN RAISE EXCEPTION 'CUSTOM_ASSESSMENTS_MISSING'; END IF;
    RAISE EXCEPTION 'FIXTURE_CUSTOM_ROLLBACK' USING ERRCODE='P0C09';
   EXCEPTION WHEN SQLSTATE 'P0C09' THEN NULL;
   END;
   -- A historical standalone discipline must survive in the origin but not be copied.
   BEGIN
    INSERT INTO public.curso_curriculos(id,escola_id,curso_id,ano_letivo_id,classe_id,version,status)
      VALUES(aid(980),aid(1),c,aid(10),cl,98,'draft');
    INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,obrigatoria,ativo,grupo_opcao_turma)
      VALUES(aid(982),aid(1),c,cl,aid(981),aid(980),false,true,NULL);
    UPDATE public.curso_curriculos SET status='archived' WHERE id=aid(980);
    INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id)
      VALUES(aid(1),a,aid(982),aid(1000));
    BEGIN
     PERFORM public.duplicar_turmas_selectivas_v1(aid(1),aid(10),jsonb_build_array(
       jsonb_build_object('origem_id',a,'nome','Copy Legacy Standalone','codigo','COPY-LEGACY-STANDALONE','letra','H')));
     RAISE EXCEPTION 'DUPLICATION_LEGACY_STANDALONE_ACCEPTED';
    EXCEPTION WHEN check_violation THEN
     IF SQLERRM <> 'Reveja as disciplinas da turma original antes de duplicar.' THEN RAISE; END IF;
    END;
    IF EXISTS(SELECT 1 FROM public.turmas WHERE nome='Copy Legacy Standalone')
      OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=aid(1) AND turma_id=a AND curso_matriz_id=aid(982))
    THEN RAISE EXCEPTION 'DUPLICATION_LEGACY_STANDALONE_PARTIAL'; END IF;
    RAISE EXCEPTION 'FIXTURE_STANDALONE_ROLLBACK' USING ERRCODE='P0C08';
   EXCEPTION WHEN SQLSTATE 'P0C08' THEN NULL;
   END;
   -- A stale version with identical matrix semantics can be mapped to the
   -- published identity without copying operational records.
   BEGIN
    INSERT INTO public.curso_curriculos(id,escola_id,curso_id,ano_letivo_id,classe_id,version,status)
      VALUES(aid(989),aid(1),c,aid(10),cl,99,'draft');
    INSERT INTO public.curso_matriz
      SELECT (jsonb_populate_record(NULL::public.curso_matriz,
        to_jsonb(cm)||jsonb_build_object('id',aid(990),'curso_curriculo_id',aid(989)))).*
      FROM public.curso_matriz cm JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id
      WHERE cm.escola_id=aid(1) AND cm.curso_id=c AND cm.disciplina_id=en AND cc.status='published';
    UPDATE public.turma_disciplinas SET curso_matriz_id=aid(990)
      WHERE escola_id=aid(1) AND turma_id=a AND curso_matriz_id IN
      (SELECT id FROM public.curso_matriz WHERE escola_id=aid(1) AND curso_id=c AND disciplina_id=en AND id<>aid(990));
    IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=aid(1) AND turma_id=a AND curso_matriz_id=aid(990))
    THEN RAISE EXCEPTION 'DUPLICATION_EQUIVALENT_FIXTURE_MISSING'; END IF;
    dup:=public.duplicar_turmas_selectivas_v1(aid(1),aid(10),jsonb_build_array(
      jsonb_build_object('origem_id',a,'nome','Copy Equivalent','codigo','COPY-EQUIV','letra','E')));
    IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id
      WHERE td.turma_id=(dup->'turmas'->0->>'id')::uuid AND cm.disciplina_id=en AND cc.status='published'
        AND td.carga_horaria_semanal=7 AND td.entra_no_horario=false AND td.professor_id IS NULL)
    THEN RAISE EXCEPTION 'DUPLICATION_EQUIVALENT_VERSION_LOST'; END IF;
    UPDATE public.curso_matriz SET carga_horaria_semanal=carga_horaria_semanal+1 WHERE id=aid(990);
    BEGIN
      PERFORM public.duplicar_turmas_selectivas_v1(aid(1),aid(10),jsonb_build_array(
        jsonb_build_object('origem_id',a,'nome','Copy Changed','codigo','COPY-CHANGED','letra','G')));
      RAISE EXCEPTION 'DUPLICATION_CHANGED_VERSION_ACCEPTED';
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM <> 'Reveja as disciplinas da turma original antes de duplicar.' THEN RAISE; END IF;
    END;
    RAISE EXCEPTION 'FIXTURE_EQUIVALENT_ROLLBACK' USING ERRCODE='P0C06';
   EXCEPTION WHEN SQLSTATE 'P0C06' THEN NULL;
   END;
   BEGIN
    PERFORM public.duplicar_turmas_selectivas_v1(aid(1),aid(10),jsonb_build_array(
      jsonb_build_object('origem_id',a,'nome','Copy E','codigo','COPY-E','letra','E'),
      jsonb_build_object('origem_id',b,'nome','Copy A','codigo','COPY-A','letra','F')));
    RAISE EXCEPTION 'DUPLICATION_CONFLICT_ACCEPTED';
   EXCEPTION WHEN unique_violation THEN NULL;
   END;
   IF EXISTS(SELECT 1 FROM public.turmas WHERE nome='Copy E') THEN RAISE EXCEPTION 'DUPLICATION_PARTIAL_WRITE'; END IF;
   -- An incompatible legacy alternative is not silently copied or deleted.
   BEGIN
    INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id)
      SELECT aid(1),a,id FROM public.curso_matriz
      WHERE escola_id=aid(1) AND curso_id=c AND disciplina_id=fr
        AND curso_curriculo_id=(SELECT id FROM public.curso_curriculos
          WHERE escola_id=aid(1) AND curso_id=c AND status='published');
    BEGIN
     UPDATE public.turma_disciplinas SET personalizada_turma=true
       WHERE escola_id=aid(1) AND turma_id=a AND curso_matriz_id IN
         (SELECT id FROM public.curso_matriz WHERE escola_id=aid(1) AND curso_id=c AND disciplina_id=fr);
     RAISE EXCEPTION 'REJECTED_ALTERNATIVE_MARK_ACCEPTED';
    EXCEPTION WHEN check_violation THEN
     IF SQLERRM <> 'Disciplina incompatível com a turma ou as opções curriculares.' THEN RAISE; END IF;
    END;
    BEGIN
     PERFORM public.duplicar_turmas_selectivas_v1(aid(1),aid(10),jsonb_build_array(
       jsonb_build_object('origem_id',a,'nome','Copy Legacy','codigo','COPY-LEGACY','letra','I')));
     RAISE EXCEPTION 'DUPLICATION_REJECTED_ALTERNATIVE_ACCEPTED';
    EXCEPTION WHEN check_violation THEN
     IF SQLERRM <> 'Reveja as disciplinas da turma original antes de duplicar.' THEN RAISE; END IF;
    END;
    IF EXISTS(SELECT 1 FROM public.turmas WHERE nome='Copy Legacy')
      OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id
        WHERE td.escola_id=aid(1) AND td.turma_id=a AND cm.disciplina_id=fr)
    THEN RAISE EXCEPTION 'DUPLICATION_EXTRA_OFFERING_PARTIAL'; END IF;
    RAISE EXCEPTION 'FIXTURE_EXTRA_OFFERING_ROLLBACK' USING ERRCODE='P0C05';
   EXCEPTION WHEN SQLSTATE 'P0C05' THEN NULL;
   END;
   BEGIN
    PERFORM public.duplicar_turmas_selectivas_v1(aid(2),aid(10),jsonb_build_array(jsonb_build_object('origem_id',a,'nome','Denied','codigo','DENIED','letra','Z')));
    RAISE EXCEPTION 'DUPLICATION_TENANT_ACCEPTED';
   EXCEPTION WHEN insufficient_privilege THEN NULL;
   END;
   RAISE EXCEPTION 'FIXTURE_DUPLICATION_ROLLBACK' USING ERRCODE='P0C04';
  END;
 EXCEPTION WHEN SQLSTATE 'P0C04' THEN NULL;
 END;

 r:=public.curriculo_ensure_editable_class(aid(1),c,cl,aid(10)); draft:=(r->>'draftCurriculoId')::uuid;
 IF (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=draft AND grupo_opcao_turma='lingua')<>2 THEN RAISE EXCEPTION 'CLONE_GROUP_LOST'; END IF;
 -- Exercise a genuine bulk creation, then roll it back before publishing.
 SELECT disciplina_id INTO math FROM public.curso_matriz WHERE curso_curriculo_id=draft AND preset_subject_id=aid(812);
 SELECT disciplina_id INTO elective FROM public.curso_matriz WHERE curso_curriculo_id=draft AND preset_subject_id=aid(813);
 BEGIN
  r:=public.curriculo_assign_cohort_group(aid(1),c,cl,aid(10),draft,'outra_escolha',ARRAY[math,elective]);
  IF (r->>'updated')::int<>2 OR (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=draft AND grupo_opcao_turma='outra_escolha' AND classificacao='optativa' AND obrigatoria IS FALSE)<>2
  THEN RAISE EXCEPTION 'BULK_CREATION_FAILED'; END IF;
  RAISE EXCEPTION 'FIXTURE_ROLLBACK' USING ERRCODE='P0C03';
 EXCEPTION WHEN SQLSTATE 'P0C03' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM public.curso_matriz WHERE curso_curriculo_id=draft AND grupo_opcao_turma='outra_escolha')
 THEN RAISE EXCEPTION 'BULK_CREATION_ROLLBACK_FAILED'; END IF;
 -- Bulk assignment is idempotent within the same draft and rejects a missing
 -- discipline without leaving partial changes. Publication still uses the original group.
 r:=public.curriculo_assign_cohort_group(aid(1),c,cl,aid(10),draft,'lingua',ARRAY[en,fr]);
 IF (r->>'updated')::int<>0 THEN RAISE EXCEPTION 'BULK_IDEMPOTENCY_FAILED'; END IF;
 BEGIN
  PERFORM public.curriculo_assign_cohort_group(aid(1),c,cl,aid(10),draft,'other',ARRAY[en,aid(9999)]);
  RAISE EXCEPTION 'INVALID_BATCH_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_CHOICE_SUBJECT_INVALID' THEN RAISE; END IF;
 END;
 IF (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=draft AND grupo_opcao_turma='lingua')<>2
 OR EXISTS(SELECT 1 FROM public.curso_matriz WHERE curso_curriculo_id=draft AND grupo_opcao_turma='other')
 THEN RAISE EXCEPTION 'INVALID_BATCH_PARTIAL_WRITE'; END IF;
 -- A draft cannot change a published choice or materialise another alternative.
 BEGIN
  PERFORM public.curriculo_set_turma_cohort_choice(aid(1),a,draft,jsonb_build_object('lingua',fr));
  RAISE EXCEPTION 'DRAFT_DIVERGENT_CHOICE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED' THEN RAISE; END IF;
 END;
 IF (SELECT opcoes_curriculares_turma->>'lingua' FROM public.turmas WHERE id=a)<>en::text
 OR (SELECT count(*) FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id
      WHERE td.turma_id=a AND cm.disciplina_id=fr)<>0
 THEN RAISE EXCEPTION 'DRAFT_DIVERGENT_CHOICE_PARTIAL'; END IF;
 r:=public.curriculo_set_turma_cohort_choice(aid(1),a,draft,jsonb_build_object('lingua',en));
 IF (r->>'requires_review')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'DRAFT_RESTORE_FLAGGED %',r; END IF;
 BEGIN
  PERFORM public.curriculo_assign_cohort_group(aid(2),c,cl,aid(10),draft,'lingua',ARRAY[en,fr]);
  RAISE EXCEPTION 'CROSS_TENANT_BATCH_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 SELECT * INTO p FROM public.curriculo_publish_atomic_v2(aid(1),c,aid(10),2,false,cl);
 IF NOT p.ok OR (p.sync_summary->>'updated')::int<>6 THEN RAISE EXCEPTION 'REPUBLICATION_FAILED %',p; END IF;
 BEGIN
  UPDATE public.curso_matriz SET grupo_opcao_turma=NULL WHERE curso_curriculo_id=draft AND grupo_opcao_turma='lingua';
  RAISE EXCEPTION 'PUBLISHED_GROUP_MUTATION_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_DRAFT_REQUIRED' THEN RAISE; END IF;
 END;
END $test$;
-- Persist ONLY in this disposable fixture for the two-session race below.
SET CONSTRAINTS ALL IMMEDIATE;
COMMIT;
SELECT 'CURRICULAR_COHORT_TEMPLATE_INTEGRATION_PASSED' AS marker;
