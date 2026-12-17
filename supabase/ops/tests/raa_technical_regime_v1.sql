\set ON_ERROR_STOP on
-- Disposable PG17. Existing global preset contract and minimal enrollment context.
CREATE SCHEMA internal;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
GRANT USAGE ON SCHEMA internal TO anon,authenticated,service_role;
CREATE TABLE public.curriculum_presets(id text PRIMARY KEY,category text,class_min integer,class_max integer);
CREATE TABLE public.curriculum_preset_calendar_contract(preset_id text PRIMARY KEY,education_subsystem text,education_level text);
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid,curriculum_key text,tipo text,nivel text);
CREATE TABLE public.classes(id uuid PRIMARY KEY,numero integer,nivel text,escola_id uuid);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,classe_id uuid,nivel_ensino text,classe_num integer,ano_numero integer,modulo_numero integer,nome text);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,turma_id uuid);
INSERT INTO public.curriculum_presets VALUES
 ('esg_puniv_cch','ESG_PUNIV',10,12),('tec_construcao_civil','TECNICO',10,13),
 ('tec_saude_analises','TECNICO_SAUDE',10,13),('tec_saude_enfermagem','TECNICO_SAUDE',10,13),
 ('esg_ciclo1','ESG_CICLO1',7,9);
INSERT INTO public.curriculum_preset_calendar_contract VALUES
 ('esg_puniv_cch','REGULAR_ADULTOS','SECONDARY'),('tec_construcao_civil','TECNICO_PROFISSIONAL','SECONDARY'),
 ('tec_saude_analises','TECNICO_PROFISSIONAL','SECONDARY'),('tec_saude_enfermagem','TECNICO_PROFISSIONAL','SECONDARY'),
 ('esg_ciclo1','REGULAR_ADULTOS','SECONDARY');
CREATE OR REPLACE FUNCTION internal.fixture_legacy_regime_atributos(p_nivel_ensino text, p_classe_num integer, p_ano_numero integer, p_modulo_numero integer, p_nome text DEFAULT NULL::text, p_nivel_legado text DEFAULT NULL::text, p_curriculum_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  v_nivel text := lower(trim(coalesce(p_nivel_ensino, p_nivel_legado, '')));
  v_classe integer := p_classe_num;
  v_ano integer := p_ano_numero;
  v_modulo integer := p_modulo_numero;
  v_texto text := lower(coalesce(p_nome, '') || ' ' || coalesce(p_curriculum_key, ''));
  v_eh_exame boolean := false;
  v_codigo text := 'transicao';
  v_formula jsonb := jsonb_build_object(
    'tipo', 'transicao',
    'mfd', '(MT1 + MT2 + MT3) / 3',
    'peso_percurso', 1.0,
    'peso_exame', 0.0
  );
  v_exames jsonb := '[]'::jsonb;
BEGIN
  IF v_nivel = '' THEN
    v_nivel := CASE
      WHEN v_texto ~ '(eja|adult)' THEN 'eja'
      WHEN coalesce(v_classe, 0) BETWEEN 1 AND 6 THEN 'primario'
      ELSE 'secundario'
    END;
  END IF;

  -- Legados que ainda não têm os campos normalizados.
  IF v_classe IS NULL AND v_texto ~ '(^|[^0-9])([0-9]{1,2})[ºªa]? *classe' THEN
    v_classe := substring(v_texto from '([0-9]{1,2})[ºªa]? *classe')::integer;
  END IF;
  IF v_ano IS NULL AND v_texto ~ '([0-9]{1,2})[ºªa]? *ano' THEN
    v_ano := substring(v_texto from '([0-9]{1,2})[ºªa]? *ano')::integer;
  END IF;
  IF v_modulo IS NULL AND v_texto ~ 'm[oó]dulo *([0-9]{1,2})' THEN
    v_modulo := substring(v_texto from 'm[oó]dulo *([0-9]{1,2})')::integer;
  END IF;

  IF (v_nivel = 'primario' AND v_classe = 6)
     OR (v_nivel = 'secundario' AND v_classe IN (9, 12))
     OR (v_nivel = 'eja' AND (v_modulo = 3 OR v_ano = 2)) THEN
    v_eh_exame := true;
  END IF;

  IF v_nivel = 'primario' AND v_classe = 6 THEN
    v_codigo := '6_classe';
  ELSIF v_nivel = 'secundario' AND v_classe = 9 THEN
    v_codigo := '9_classe';
  ELSIF v_nivel = 'secundario' AND v_classe = 12 THEN
    v_codigo := '12_classe';
  ELSIF v_nivel = 'eja' AND v_modulo = 3 THEN
    v_codigo := 'modulo_3_eja';
  ELSIF v_nivel = 'eja' AND v_ano = 2 THEN
    v_codigo := '2_ano_eja';
  END IF;

  IF v_eh_exame THEN
    v_exames := jsonb_build_array('exame_nacional', 'recurso', 'extraordinario', 'melhoria_nota');
    v_formula := CASE
      WHEN v_codigo = '12_classe' THEN jsonb_build_object(
        'tipo', 'exame_nacional',
        'mfd_combinado', '0.5 * MT3 + 0.5 * MENC',
        'mfd_simples', '0.5 * MT3 + 0.5 * NEN',
        'mfd_sem_exame_nacional', '(MT1 + MT2 + MACT3) / 3',
        'peso_percurso', 0.5,
        'peso_exame', 0.5
      )
      ELSE jsonb_build_object(
        'tipo', 'exame_nacional',
        'mfd_combinado', '0.6 * MT3 + 0.4 * MENC',
        'mfd_simples', '0.6 * MT3 + 0.4 * NEN',
        'mfd_sem_exame_nacional', '(MT1 + MT2 + MACT3) / 3',
        'peso_percurso', 0.6,
        'peso_exame', 0.4
      )
    END;
  END IF;

  RETURN jsonb_build_object(
    'eh_classe_exame', v_eh_exame,
    'codigo_regime', v_codigo,
    'nivel_ensino', v_nivel,
    'classe_num', v_classe,
    'ano_numero', v_ano,
    'modulo_numero', v_modulo,
    'tipo_exame_nacional', CASE WHEN v_eh_exame THEN 'certificativo' ELSE NULL END,
    'escala', CASE WHEN v_nivel = 'primario' THEN 'quantitativa_primario' ELSE 'quantitativa_secundario' END,
    'formula_mfd', v_formula,
    'exames_aplicaveis', v_exames
  );
END;
$function$
;
-- Legacy-only technical fixture; selection predicate tested by curricular fixture.
CREATE FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
\ir ../../migration_candidates/raa_technical_regime_v1.sql

DO $$
DECLARE v jsonb; expected jsonb; n integer; k text; base jsonb; facts jsonb;
BEGIN
 -- General education, primary, adult and preschool outputs must match the
 -- exact installed pre-candidate function, not a second hardcoded formula.
 FOR n IN 1..12 LOOP
  expected:=internal.fixture_legacy_regime_atributos(CASE WHEN n<=6 THEN 'primario' ELSE 'secundario' END,n,NULL,NULL,NULL,NULL,
   CASE WHEN n<=6 THEN 'primario_generico' WHEN n<=9 THEN 'esg_ciclo1' ELSE 'esg_puniv_cch' END);
  v:=public.resolve_regime_academico_atributos(CASE WHEN n<=6 THEN 'primario' ELSE 'secundario' END,n,NULL,NULL,NULL,NULL,
   CASE WHEN n<=6 THEN 'primario_generico' WHEN n<=9 THEN 'esg_ciclo1' ELSE 'esg_puniv_cch' END);
  IF v IS DISTINCT FROM expected THEN RAISE EXCEPTION 'general parity broken class %: %',n,v; END IF;
 END LOOP;
 FOR n IN 1..3 LOOP
  IF public.resolve_regime_academico_atributos('eja',NULL,NULL,n)
   IS DISTINCT FROM internal.fixture_legacy_regime_atributos('eja',NULL,NULL,n)
  THEN RAISE EXCEPTION 'EJA module parity broken'; END IF;
 END LOOP;
 FOR n IN 1..2 LOOP
  IF public.resolve_regime_academico_atributos('eja',NULL,n,NULL)
   IS DISTINCT FROM internal.fixture_legacy_regime_atributos('eja',NULL,n,NULL)
  THEN RAISE EXCEPTION 'EJA year parity broken'; END IF;
 END LOOP;
 IF public.resolve_regime_academico_atributos('pre_escolar',NULL,NULL,NULL)
   IS DISTINCT FROM internal.fixture_legacy_regime_atributos('pre_escolar',NULL,NULL,NULL)
 THEN RAISE EXCEPTION 'preschool parity broken'; END IF;
 FOREACH k IN ARRAY ARRAY['tec_construcao_civil','tec_saude_analises','tec_saude_enfermagem'] LOOP
  FOR n IN 10..13 LOOP
   v:=public.resolve_regime_academico_atributos('secundario',n,NULL,NULL,NULL,NULL,k);
   IF v->>'subsistema' IS DISTINCT FROM 'tecnico_profissional'
    OR v->>'modalidade_tecnica' IS DISTINCT FROM 'formacao_media_tecnica_regular'
    OR (v->>'classe_terminal')::int IS DISTINCT FROM 13
    OR (v->>'etapa_terminal')::boolean IS DISTINCT FROM (n=13)
    OR v->>'politica_academica' IS DISTINCT FROM 'pendente_homologacao_tecnica'
    OR v#>>'{formula_mfd,tipo}' IS DISTINCT FROM 'politica_tecnica_pendente'
    OR v#>>'{formula_mfd,peso_percurso}' IS NOT NULL
    OR v#>>'{formula_mfd,peso_exame}' IS NOT NULL
   THEN RAISE EXCEPTION 'technical regime misclassified %/%: %',k,n,v; END IF;
   IF internal.raa_technical_progression_pending_v1(v)->>'decision' IS DISTINCT FROM 'pendente' THEN
    RAISE EXCEPTION 'technical gate failed'; END IF;
  END LOOP;
 END LOOP;
 v:=public.resolve_regime_academico_atributos('secundario',13,NULL,NULL,NULL,NULL,NULL);
 IF v->>'modalidade_tecnica' IS DISTINCT FROM 'por_confirmar' OR v->>'subsistema' IS DISTINCT FROM 'por_confirmar' THEN RAISE EXCEPTION 'unclassified 13th accepted'; END IF;
 v:=public.resolve_regime_academico_atributos('eja',13,NULL,NULL,NULL,NULL,'tec_saude_analises');
 IF v->>'modalidade_tecnica' IS DISTINCT FROM 'por_confirmar' THEN RAISE EXCEPTION 'nonregular technical assumed'; END IF;
 v:=public.resolve_regime_academico_atributos('secundario',12,NULL,NULL,NULL,NULL,'tec_desconhecido');
 IF v->>'modalidade_tecnica' IS DISTINCT FROM 'por_confirmar' THEN RAISE EXCEPTION 'unknown preset accepted'; END IF;
 base:=public.resolve_regime_academico_atributos('secundario',13,NULL,NULL,NULL,NULL,'tec_construcao_civil');
 facts:='{"plano_curricular_integral":"aprovado","projecto_tecnologico":"aprovado","estagio_curricular_supervisionado":"aprovado"}';
 v:=internal.raa_technical_completion_requirements_v1(base,facts);
 IF v->>'status' IS DISTINCT FROM 'pendente' OR NOT (v->'pendentes' ? 'prova_aptidao_profissional') THEN RAISE EXCEPTION 'PAP not mandatory'; END IF;
 facts:=facts||'{"prova_aptidao_profissional":"aprovado"}';
 IF internal.raa_technical_completion_requirements_v1(base,facts)->>'status' IS DISTINCT FROM 'requisitos_cumpridos' THEN RAISE EXCEPTION 'valid technical requirements rejected'; END IF;
 IF internal.raa_technical_completion_requirements_v1(base,facts||'{"estagio_curricular_supervisionado":"reprovado"}')->>'status' IS DISTINCT FROM 'nao_cumpre' THEN RAISE EXCEPTION 'negative internship compensated'; END IF;
 IF internal.raa_technical_completion_requirements_v1(base,facts||'{"projecto_tecnologico":null}')->>'status' IS DISTINCT FROM 'pendente' THEN RAISE EXCEPTION 'missing project accepted'; END IF;
 IF internal.raa_technical_completion_requirements_v1(base,facts||'{"plano_curricular_integral":"reprovado"}')->>'apto' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'negative curriculum accepted'; END IF;
 base:=public.resolve_regime_academico_atributos('secundario',12,NULL,NULL,NULL,NULL,'tec_construcao_civil');
 IF internal.raa_technical_completion_requirements_v1(base,facts)->>'status' IS DISTINCT FROM 'nao_aplicavel' THEN RAISE EXCEPTION '12th class concluded'; END IF;
 base:=public.resolve_regime_academico_atributos('secundario',13,NULL,NULL,NULL,NULL,'tec_saude_analises');
 IF internal.raa_technical_completion_requirements_v1(base,facts)->>'status' IS DISTINCT FROM 'pendente' THEN RAISE EXCEPTION 'health practice applicability bypassed'; END IF;
 IF internal.raa_technical_completion_requirements_v1(base,facts||'{"prova_pratica_supervisionada":"reprovado"}')->>'status' IS DISTINCT FROM 'nao_cumpre' THEN RAISE EXCEPTION 'health practice negative compensated'; END IF;
 IF internal.raa_technical_completion_requirements_v1(base,facts||'{"prova_pratica_supervisionada":"aprovado"}')->>'status' IS DISTINCT FROM 'requisitos_cumpridos' THEN RAISE EXCEPTION 'health positive rejected'; END IF;
 IF has_function_privilege('authenticated','internal.raa_technical_completion_requirements_v1(jsonb,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'untrusted facts evaluator exposed'; END IF;
END $$;

-- Technical identity comes from persisted course, never the name of the class.
INSERT INTO public.cursos VALUES
 ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000010','tec_construcao_civil','geral',NULL),
 ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000010',NULL,'tecnico',NULL);
INSERT INTO public.classes VALUES ('00000000-0000-4000-8000-000000000020',12,NULL,'00000000-0000-4000-8000-000000000010');
INSERT INTO public.turmas VALUES
 ('00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000020','secundario',12,NULL,NULL,'12ª Classe A'),
 ('00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000020','secundario',12,NULL,NULL,'12ª Classe B');
INSERT INTO public.matriculas VALUES ('00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000050','00000000-0000-4000-8000-000000000030');
DO $$ DECLARE e uuid:='00000000-0000-4000-8000-000000000010'; m uuid:='00000000-0000-4000-8000-000000000040'; v jsonb;
BEGIN
 v:=public.resolve_regime_academico('00000000-0000-4000-8000-000000000030');
 IF v->>'codigo_regime' IS DISTINCT FROM 'tecnico_medio_12' THEN RAISE EXCEPTION 'canonical turma mapping lost'; END IF;
 v:=public.resolve_regime_academico('00000000-0000-4000-8000-000000000031');
 IF v->>'modalidade_tecnica' IS DISTINCT FROM 'por_confirmar' THEN RAISE EXCEPTION 'legacy technical auto-classified'; END IF;
 FOR v IN SELECT internal.klasse_raw_resolve_raa_progression_for_matricula(e,m)
 UNION ALL SELECT internal.klasse_raw_resolve_raa_decreto_for_matricula(e,m)
 UNION ALL SELECT internal.klasse_raw_resolve_raa_progression_for_matricula_generic(e,m)
 LOOP
  IF v->>'decision' IS DISTINCT FROM 'pendente' OR v->>'efetivacao_matricula_bloqueada' IS DISTINCT FROM 'true'
   OR v->>'destino' IS DISTINCT FROM 'aguardar_dados'
  THEN RAISE EXCEPTION 'technical decision bypass %',v; END IF;
 END LOOP;
END $$;
-- Global catalog descriptor is safe to read via its narrow helper; private
-- calendar tables are not granted to authenticated in this fixture.
SET ROLE authenticated;
DO $$ DECLARE v jsonb; BEGIN
 v:=public.resolve_regime_academico_atributos('secundario',13,NULL,NULL,NULL,NULL,'tec_saude_analises');
 IF v->>'modalidade_tecnica' IS DISTINCT FROM 'formacao_media_tecnica_regular' THEN RAISE EXCEPTION 'authenticated descriptor failed'; END IF;
END $$;
RESET ROLE;
SELECT 'RAA_TECHNICAL_REGIME_CONTRACT_FIXTURE_PASSED' AS marker;

-- Catalog correction must not reclassify similar names, other grades, or
-- nontechnical courses, and must not modify the original hours.
CREATE TABLE public.curriculum_preset_subjects(
 id integer PRIMARY KEY,preset_id text,grade_level text,name text,component text,subject_type text,weekly_hours integer,is_active boolean);
CREATE TABLE public.curriculum_preset_subjects_expected(LIKE public.curriculum_preset_subjects);
INSERT INTO public.curriculum_preset_subjects VALUES
 (1,'tec_construcao_civil','13ª Classe','Estágio Curricular','TECNICA','projeto',20,true),
 (2,'tec_construcao_civil','13ª Classe','Projecto Tecnológico','TECNICA','core',8,true),
 (3,'tec_saude_analises','13ª Classe','Estágio Curricular','TECNICA','estagio',20,true),
 (4,'tec_construcao_civil','12ª Classe','Estágio Curricular','TECNICA','core',4,true),
 (5,'esg_puniv_cch','13ª Classe','Estágio Curricular','TECNICA','core',6,true),
 (6,'tec_construcao_civil','13ª Classe','Desenho de Projecto','TECNICA','core',6,true),
 (7,'tec_construcao_civil','13ª Classe','Estágio Curricular','TECNICA','core',20,false);
INSERT INTO public.curriculum_preset_subjects_expected SELECT * FROM public.curriculum_preset_subjects WHERE is_active;
\ir ../../migration_candidates/raa_technical_catalog_semantics_v1.sql
\ir ../../migration_candidates/raa_technical_catalog_semantics_v1.sql
DO $$ BEGIN
 IF (SELECT array_agg(subject_type ORDER BY id) FROM public.curriculum_preset_subjects)
 IS DISTINCT FROM ARRAY['estagio','projeto','estagio','core','core','core','core']::text[]
 OR (SELECT array_agg(subject_type ORDER BY id) FROM public.curriculum_preset_subjects_expected)
 IS DISTINCT FROM ARRAY['estagio','projeto','estagio','core','core','core']::text[]
 OR (SELECT array_agg(weekly_hours ORDER BY id) FROM public.curriculum_preset_subjects)
 IS DISTINCT FROM ARRAY[20,8,20,4,6,6,20]::integer[]
 THEN RAISE EXCEPTION 'technical catalog correction scope regression'; END IF;
END $$;
SELECT 'RAA_TECHNICAL_CATALOG_SEMANTICS_FIXTURE_PASSED' AS marker;
