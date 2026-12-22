-- Synthetic PG17 fixture using the installed canonical MV projection and
-- calculation functions captured by metadata-only inspection 2026-12-22.
-- Installed pg_get_viewdef(..., false) md5: 90b5a8ef1c01bb746b3ad57cbc24ab0f.
-- No production pupil data, IDs, grades, cron or migrations are replayed.
CREATE SCHEMA IF NOT EXISTS internal;
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
GRANT USAGE ON SCHEMA internal TO anon, authenticated, service_role;
CREATE TABLE internal.boletim_refresh_state (
  singleton boolean PRIMARY KEY DEFAULT true,
  dirty_version bigint NOT NULL DEFAULT 1,
  refreshed_version bigint NOT NULL DEFAULT 1,
  last_refreshed_at timestamptz
);
INSERT INTO internal.boletim_refresh_state VALUES (true,1,1,NULL);

CREATE TABLE public.configuracoes_escola(escola_id uuid PRIMARY KEY, modelo_avaliacao text, avaliacao_config jsonb);
CREATE TABLE public.modelos_avaliacao(id uuid PRIMARY KEY, escola_id uuid NOT NULL, curso_id uuid, tipo text, nome text, componentes jsonb, formula jsonb, is_default boolean);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY, escola_id uuid NOT NULL, aluno_id uuid NOT NULL, turma_id uuid NOT NULL, session_id uuid NOT NULL, ano_letivo integer, status text NOT NULL);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY, escola_id uuid NOT NULL, turma_id uuid NOT NULL, curso_matriz_id uuid NOT NULL, avaliacao_modelo_snapshot jsonb, conta_para_media_med boolean);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY, escola_id uuid NOT NULL, curso_id uuid NOT NULL, classe_id uuid NOT NULL, disciplina_id uuid NOT NULL, avaliacao_mode text, avaliacao_modelo_id uuid, avaliacao_disciplina_id uuid, modelo_excecao_id uuid, ativo boolean, obrigatoria boolean, grupo_opcao_turma text);
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY, escola_id uuid NOT NULL, nome text NOT NULL, sigla text);
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY, escola_id uuid NOT NULL, turma_disciplina_id uuid NOT NULL, ano_letivo integer NOT NULL, nome text, tipo text, trimestre integer, peso numeric);
CREATE TABLE public.notas(id uuid PRIMARY KEY, escola_id uuid NOT NULL, matricula_id uuid NOT NULL, avaliacao_id uuid NOT NULL, valor numeric, is_isento boolean);
CREATE TABLE internal.matricula_curricular_opcoes(matricula_id uuid NOT NULL, turma_disciplina_id uuid NOT NULL, escola_id uuid NOT NULL, turma_id uuid NOT NULL, session_id uuid NOT NULL, curso_matriz_id uuid NOT NULL, revision uuid NOT NULL, selected boolean NOT NULL, PRIMARY KEY(matricula_id,turma_disciplina_id));

CREATE INDEX ON public.matriculas(escola_id,turma_id);
CREATE INDEX ON public.turma_disciplinas(escola_id,turma_id);
CREATE INDEX ON public.avaliacoes(turma_disciplina_id,ano_letivo);
CREATE INDEX ON public.notas(matricula_id,avaliacao_id);
CREATE INDEX ON public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id);
CREATE INDEX ON public.modelos_avaliacao(escola_id,curso_id);

CREATE OR REPLACE FUNCTION internal.matricula_curricular_enabled_v1()
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ SELECT true $function$;

CREATE OR REPLACE FUNCTION internal.matricula_curricular_offers_v1(p_school uuid, p_enrollment uuid)
 RETURNS TABLE(offering_id uuid, disciplina_id uuid, matrix_id uuid, obrigatoria boolean, selected boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT td.id,cm.disciplina_id,cm.id,(cm.obrigatoria IS DISTINCT FROM false OR cm.grupo_opcao_turma IS NOT NULL),
   CASE WHEN (cm.obrigatoria IS DISTINCT FROM false OR cm.grupo_opcao_turma IS NOT NULL) OR NOT internal.matricula_curricular_enabled_v1() THEN true
        WHEN NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes x WHERE x.matricula_id=m.id) THEN true
        ELSE coalesce(o.selected,false) END
 FROM public.matriculas m
 JOIN public.turma_disciplinas td ON td.escola_id=m.escola_id AND td.turma_id=m.turma_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 LEFT JOIN internal.matricula_curricular_opcoes o ON o.matricula_id=m.id AND o.turma_disciplina_id=td.id
 AND o.escola_id=m.escola_id AND o.turma_id=m.turma_id AND o.session_id=m.session_id AND o.curso_matriz_id=cm.id
 WHERE m.id=p_enrollment AND m.escola_id=p_school
$function$;

CREATE OR REPLACE FUNCTION internal.matricula_curricular_eligible_v1(p_school uuid, p_enrollment uuid, p_offering uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NOT internal.matricula_curricular_enabled_v1() OR NOT EXISTS(
   SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=p_enrollment
 ) THEN RETURN true; END IF;
 IF EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=p_enrollment
   AND NOT EXISTS(SELECT 1 FROM public.matriculas m JOIN public.turma_disciplinas td
     ON td.escola_id=m.escola_id AND td.turma_id=m.turma_id
     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
     WHERE m.id=p_enrollment AND m.escola_id=p_school AND o.escola_id=m.escola_id
       AND o.turma_id=m.turma_id AND o.session_id=m.session_id AND o.turma_disciplina_id=td.id
       AND o.curso_matriz_id=cm.id AND cm.obrigatoria=false AND cm.grupo_opcao_turma IS NULL))
 OR EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(p_school,p_enrollment) f
   WHERE NOT f.obrigatoria AND NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o
     WHERE o.matricula_id=p_enrollment AND o.turma_disciplina_id=f.offering_id))
 THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONTEXT_CHANGED' USING ERRCODE='40001'; END IF;
 RETURN EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(p_school,p_enrollment) f
   WHERE f.offering_id=p_offering AND f.selected);
END $function$;

CREATE OR REPLACE FUNCTION internal.raa_general_period_components_v1(p_snapshot jsonb, p_period integer)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE v_rules jsonb; v_component jsonb; v_codes text[]:=ARRAY[]::text[]; v_code text;
BEGIN
  v_rules:=p_snapshot->'formula'->'raa_106_26_periods';
  IF v_rules IS NULL THEN RETURN NULL; END IF;
  IF p_snapshot->>'tipo' IS DISTINCT FROM 'trimestral'
     OR p_snapshot->>'estado' IS DISTINCT FROM 'resolvido'
     OR p_period IS NULL OR p_period NOT BETWEEN 1 AND 3
     OR jsonb_typeof(v_rules->p_period::text) IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'RAA_PERIOD_CONTRACT_INVALID' USING ERRCODE='23514'; END IF;
  FOR v_component IN SELECT value FROM jsonb_array_elements(v_rules->p_period::text) LOOP
    v_code:=v_component->>'code';
    IF v_code IS NULL OR v_code NOT IN ('MAC','NPT') OR v_code=ANY(v_codes)
      OR v_component->>'ativo'='false'
      OR jsonb_typeof(v_component->'peso') IS DISTINCT FROM 'number'
      OR (v_component->>'peso')::numeric<=0
    THEN RAISE EXCEPTION 'RAA_PERIOD_CONTRACT_INVALID' USING ERRCODE='23514'; END IF;
    v_codes:=array_append(v_codes,v_code);
  END LOOP;
  IF NOT ('MAC'=ANY(v_codes)) OR (p_period<>3 AND NOT ('NPT'=ANY(v_codes)))
    OR (p_period=3 AND p_snapshot->'regras'->>'raa_profile'='transition' AND NOT ('NPT'=ANY(v_codes)))
    OR (p_period=3 AND p_snapshot->'regras'->>'raa_profile'='exam_class' AND 'NPT'=ANY(v_codes))
    OR coalesce(p_snapshot->'regras'->>'raa_profile','') NOT IN ('transition','exam_class')
  THEN RAISE EXCEPTION 'RAA_PERIOD_CONTRACT_INVALID' USING ERRCODE='23514'; END IF;
  RETURN v_codes;
END $function$;

CREATE OR REPLACE FUNCTION internal.raa_general_period_summary_v1(p_formula jsonb, p_term integer, p_notes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE s jsonb; codes text[]; code text; item jsonb; v jsonb; legacy_pt jsonb;
  total integer:=0; recorded integer:=0; sum_grade numeric:=0; sum_weight numeric:=0;
  w numeric; note_value numeric; selected jsonb:='{}'::jsonb;
BEGIN
 IF NOT coalesce(p_formula ? 'raa_106_26_periods',false) THEN RETURN NULL; END IF;
 -- A LEFT JOIN placeholder for an offering without instruments is not a term.
 -- Keep the existing missing-grade row, never fail the global refresh.
 IF p_term IS NULL THEN RETURN NULL; END IF;
 s:=jsonb_build_object('tipo','trimestral','estado','resolvido',
   'regras',jsonb_build_object('raa_profile',p_formula->>'raa_profile'),'formula',p_formula);
 codes:=internal.raa_general_period_components_v1(s,p_term);
 IF codes IS NULL OR cardinality(codes)=0 THEN RAISE EXCEPTION 'RAA_PERIOD_CONTRACT_INVALID' USING ERRCODE='23514'; END IF;
 total:=cardinality(codes);
 FOREACH code IN ARRAY codes LOOP
   SELECT value INTO STRICT item FROM jsonb_array_elements(p_formula->'raa_106_26_periods'->p_term::text)
    WHERE value->>'code'=code;
   w:=(item->>'peso')::numeric;
   v:=p_notes->code;
   IF code='NPT' THEN
     legacy_pt:=p_notes->'PT';
     IF jsonb_typeof(v)='number' AND jsonb_typeof(legacy_pt)='number' AND v IS DISTINCT FROM legacy_pt
       THEN RAISE EXCEPTION 'RAA_PERIOD_ALIAS_CONFLICT' USING ERRCODE='23514'; END IF;
     IF v IS NULL OR v='null'::jsonb THEN v:=legacy_pt; END IF;
   END IF;
   selected:=selected||jsonb_build_object(code,v);
   IF v IS NULL OR v='null'::jsonb THEN CONTINUE; END IF;
   IF jsonb_typeof(v) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'RAA_PERIOD_NOTE_INVALID' USING ERRCODE='23514'; END IF;
   note_value:=(v#>>'{}')::numeric;
   IF note_value<0 OR note_value>20 THEN RAISE EXCEPTION 'RAA_PERIOD_NOTE_INVALID' USING ERRCODE='23514'; END IF;
   recorded:=recorded+1; sum_grade:=sum_grade+note_value*w; sum_weight:=sum_weight+w;
 END LOOP;
 RETURN jsonb_build_object('notes',selected,'expected',total,'recorded',recorded,
   'missing',total-recorded,'score',CASE WHEN recorded=total THEN CASE WHEN p_term=3 AND p_formula->>'raa_profile'='exam_class' THEN sum_grade/nullif(sum_weight,0) ELSE round(sum_grade/nullif(sum_weight,0),0) END END);
END $function$;

CREATE OR REPLACE FUNCTION public.calcular_media_trimestral(p_notas jsonb, p_regras jsonb)
 RETURNS numeric
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_tipo text;
  v_chaves jsonb;
  v_pesos jsonb;
  v_chave text;
  v_soma numeric := 0;
  v_soma_pesos numeric := 0;
  v_nota numeric;
  v_peso numeric;
  v_count int := 0;
BEGIN
  IF p_notas IS NULL OR p_regras IS NULL THEN
    RETURN NULL;
  END IF;

  v_tipo := p_regras->>'tipo';
  v_chaves := p_regras->'mt_formula';
  v_pesos := p_regras->'pesos';

  IF v_tipo = 'aritmetica_simples' THEN
    FOR v_chave IN SELECT jsonb_array_elements_text(v_chaves)
    LOOP
      v_nota := (p_notas->>v_chave)::numeric;

      IF v_nota IS NOT NULL THEN
        v_soma := v_soma + v_nota;
        v_count := v_count + 1;
      END IF;
    END LOOP;

    IF v_count = 0 THEN
      RETURN NULL;
    END IF;

    RETURN ROUND(v_soma / v_count, 0);
  ELSIF v_tipo = 'ponderada' THEN
    FOR v_chave IN SELECT jsonb_array_elements_text(v_chaves)
    LOOP
      v_nota := (p_notas->>v_chave)::numeric;
      v_peso := (v_pesos->>v_chave)::numeric;

      IF v_nota IS NOT NULL AND v_peso IS NOT NULL THEN
        v_soma := v_soma + (v_nota * v_peso);
        v_soma_pesos := v_soma_pesos + v_peso;
      END IF;
    END LOOP;

    IF v_soma_pesos = 0 THEN
      RETURN NULL;
    END IF;

    RETURN ROUND(v_soma / v_soma_pesos, 0);
  ELSE
    RETURN NULL;
  END IF;
END;
$function$;


CREATE FUNCTION internal.fixture_id(p_school integer, p_kind text, p_n integer)
RETURNS uuid LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT md5(p_school::text || '-' || p_kind || '-' || p_n::text)::uuid;
$$;

CREATE FUNCTION internal.fixture_seed_school(p_school integer, p_students integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 s uuid := internal.fixture_id(p_school,'school',0);
 c uuid := internal.fixture_id(p_school,'course',0);
 k uuid := internal.fixture_id(p_school,'class',0);
 y uuid := internal.fixture_id(p_school,'year',2026);
 v_formula jsonb := '{"tipo":"ponderada","mt_formula":["MAC","NPP","PT"],"pesos":{"MAC":1,"NPP":2,"PT":3}}';
BEGIN
 INSERT INTO public.configuracoes_escola VALUES (s,'SIMPLIFICADO','{}');
 INSERT INTO public.modelos_avaliacao VALUES
  (internal.fixture_id(p_school,'model',1),s,c,'trimestral','Fixture', '[]',v_formula,true);
 INSERT INTO public.disciplinas_catalogo
 SELECT internal.fixture_id(p_school,'disc',d), s, 'Disciplina '||d, 'D'||d
 FROM generate_series(1,12) d;
 INSERT INTO public.curso_matriz
 SELECT internal.fixture_id(p_school,'matrix',d),s,c,k,internal.fixture_id(p_school,'disc',d),
        CASE WHEN d=8 THEN 'inherit_disciplina' ELSE 'custom' END,internal.fixture_id(p_school,'model',1),internal.fixture_id(p_school,'disc',d),NULL,true,d<>11,NULL
 FROM generate_series(1,12) d;
 INSERT INTO public.matriculas
 SELECT internal.fixture_id(p_school,'m',i),s,internal.fixture_id(p_school,'student',i),
        internal.fixture_id(p_school,'turma',(i-1)/50+1),y,2026,'ativo'
 FROM generate_series(1,p_students) i;
 INSERT INTO public.turma_disciplinas
 SELECT internal.fixture_id(p_school,'td',t*100+d),s,internal.fixture_id(p_school,'turma',t),
        internal.fixture_id(p_school,'matrix',d),
   CASE
    WHEN d IN (2,3) THEN jsonb_build_object('tipo','trimestral','estado','resolvido',
      'regras',jsonb_build_object('raa_profile',CASE WHEN d=2 THEN 'exam_class' ELSE 'transition' END),
      'formula',jsonb_build_object('tipo','aritmetica_simples','mt_formula',jsonb_build_array('MAC','NPT'),
      'raa_106_26_periods',jsonb_build_object(
        '1','[{"code":"MAC","peso":1},{"code":"NPT","peso":1}]'::jsonb,
        '2','[{"code":"MAC","peso":1},{"code":"NPT","peso":1}]'::jsonb,
        '3',CASE WHEN d=2 THEN '[{"code":"MAC","peso":1}]'::jsonb ELSE '[{"code":"MAC","peso":1},{"code":"NPT","peso":1}]'::jsonb END)))
    WHEN d=4 THEN '{"tipo":"trimestral","estado":"pendente"}'::jsonb
    ELSE NULL
   END, d<>5
 FROM generate_series(1,(p_students+49)/50) t CROSS JOIN generate_series(1,12) d;
 INSERT INTO public.avaliacoes
 SELECT internal.fixture_id(p_school,'av',t*10000+d*100+term*10+instrument),s,
        internal.fixture_id(p_school,'td',t*100+d),2026,
        code,code,term,1
 FROM generate_series(1,(p_students+49)/50) t
 CROSS JOIN generate_series(1,11) d
 CROSS JOIN generate_series(1,3) term
 CROSS JOIN generate_series(1,3) instrument
 CROSS JOIN LATERAL (SELECT CASE
    WHEN instrument=1 THEN 'MAC'
    WHEN d IN (2,3) THEN 'NPT'
    WHEN instrument=2 THEN 'NPP' ELSE 'PT' END code) x
 WHERE (d NOT IN (2,3) OR instrument<=2) AND NOT (d=2 AND term=3 AND instrument=2);
 INSERT INTO public.notas
 SELECT internal.fixture_id(p_school,'note',i*10000+d*100+term*10+instrument),s,
        internal.fixture_id(p_school,'m',i),
        internal.fixture_id(p_school,'av',((i-1)/50+1)*10000+d*100+term*10+instrument),
        (i+d+term+instrument)%21, i=3 AND d=6
 FROM generate_series(1,p_students) i
 CROSS JOIN generate_series(1,11) d
 CROSS JOIN generate_series(1,3) term
 CROSS JOIN generate_series(1,3) instrument
 WHERE (d NOT IN (2,3) OR instrument<=2) AND NOT (d=2 AND term=3 AND instrument=2)
   AND NOT ((i+d+instrument+term)%23=0);
 INSERT INTO internal.matricula_curricular_opcoes
 SELECT internal.fixture_id(p_school,'m',1),internal.fixture_id(p_school,'td',111),s,
   internal.fixture_id(p_school,'turma',1),y,
   internal.fixture_id(p_school,'matrix',11),internal.fixture_id(p_school,'revision',1),false;
END $$;

-- Actual current-school enrolment counts observed in aggregate: 1150,929,38.
SELECT internal.fixture_seed_school(1,1150);
SELECT internal.fixture_seed_school(2,929);
SELECT internal.fixture_seed_school(3,38);
ANALYZE;

CREATE MATERIALIZED VIEW internal.mv_boletim_por_matricula AS
 WITH raw AS (
         WITH configuracoes AS (
                 SELECT configuracoes_escola.escola_id,
                    COALESCE(configuracoes_escola.modelo_avaliacao, 'SIMPLIFICADO'::text) AS modelo_avaliacao,
                    configuracoes_escola.avaliacao_config
                   FROM configuracoes_escola
                ), componentes_escola AS (
                 SELECT c.escola_id,
                    upper(comp.code) AS code,
                    comp.peso,
                    COALESCE(comp.ativo, true) AS ativo
                   FROM (configuracoes c
                     LEFT JOIN LATERAL jsonb_to_recordset(
                        CASE
                            WHEN (jsonb_typeof((c.avaliacao_config -> 'componentes'::text)) = 'array'::text) THEN (c.avaliacao_config -> 'componentes'::text)
                            ELSE '[]'::jsonb
                        END) comp(code text, peso numeric, ativo boolean) ON (true))
                ), componentes_modelo AS (
                 SELECT ma.id AS modelo_id,
                    upper(comp.code) AS code,
                    comp.peso,
                    COALESCE(comp.ativo, true) AS ativo
                   FROM (modelos_avaliacao ma
                     LEFT JOIN LATERAL jsonb_to_recordset(
                        CASE
                            WHEN (jsonb_typeof(ma.componentes) = 'array'::text) THEN ma.componentes
                            ELSE '[]'::jsonb
                        END) comp(code text, peso numeric, ativo boolean) ON (true))
                ), base AS (
                 SELECT m.id AS matricula_id,
                    m.aluno_id,
                    m.turma_id,
                    m.escola_id,
                    m.ano_letivo,
                    td.id AS turma_disciplina_id,
                    td.avaliacao_modelo_snapshot,
                    COALESCE(td.conta_para_media_med, true) AS conta_para_media_med,
                    cm.disciplina_id,
                    cm.curso_id,
                    cm.classe_id,
                    cm.avaliacao_mode,
                    cm.avaliacao_modelo_id,
                    cm.avaliacao_disciplina_id,
                    cm.modelo_excecao_id,
                    dc.nome AS disciplina_nome,
                    dc.sigla AS disciplina_sigla
                   FROM (((matriculas m
                     JOIN turma_disciplinas td ON (((td.turma_id = m.turma_id) AND (td.escola_id = m.escola_id) AND internal.matricula_curricular_eligible_v1(m.escola_id, m.id, td.id))))
                     JOIN curso_matriz cm ON ((cm.id = td.curso_matriz_id)))
                     JOIN disciplinas_catalogo dc ON ((dc.id = cm.disciplina_id)))
                  WHERE (m.status = ANY (ARRAY['ativo'::text, 'ativa'::text, 'active'::text]))
                ), matriz_base AS (
                 SELECT cm.escola_id,
                    cm.curso_id,
                    cm.classe_id,
                    cm.disciplina_id,
                    cm.avaliacao_modelo_id
                   FROM curso_matriz cm
                  WHERE (cm.ativo = true)
                ), avaliacoes AS (
                 SELECT b.matricula_id,
                    b.aluno_id,
                    b.turma_id,
                    b.escola_id,
                    b.ano_letivo,
                    b.turma_disciplina_id,
                    b.avaliacao_modelo_snapshot,
                    b.conta_para_media_med,
                    b.disciplina_id,
                    b.curso_id,
                    b.classe_id,
                    b.avaliacao_mode,
                    b.avaliacao_modelo_id,
                    b.avaliacao_disciplina_id,
                    b.modelo_excecao_id,
                    b.disciplina_nome,
                    b.disciplina_sigla,
                    a.id AS avaliacao_id,
                    a.nome AS avaliacao_nome,
                    a.tipo AS avaliacao_tipo,
                    a.trimestre,
                    a.peso AS avaliacao_peso
                   FROM (base b
                     LEFT JOIN public.avaliacoes a ON (((a.turma_disciplina_id = b.turma_disciplina_id) AND (a.ano_letivo = b.ano_letivo))))
                ), notas AS (
                 SELECT a.matricula_id,
                    a.aluno_id,
                    a.turma_id,
                    a.escola_id,
                    a.ano_letivo,
                    a.turma_disciplina_id,
                    a.avaliacao_modelo_snapshot,
                    a.conta_para_media_med,
                    a.disciplina_id,
                    a.curso_id,
                    a.classe_id,
                    a.avaliacao_mode,
                    a.avaliacao_modelo_id,
                    a.avaliacao_disciplina_id,
                    a.modelo_excecao_id,
                    a.disciplina_nome,
                    a.disciplina_sigla,
                    a.avaliacao_id,
                    a.avaliacao_nome,
                    a.avaliacao_tipo,
                    a.trimestre,
                    a.avaliacao_peso,
                    n.valor AS nota,
                    COALESCE(n.is_isento, false) AS is_isento
                   FROM (avaliacoes a
                     LEFT JOIN public.notas n ON (((n.matricula_id = a.matricula_id) AND (n.avaliacao_id = a.avaliacao_id))))
                ), calc AS (
                 SELECT n.matricula_id,
                    n.aluno_id,
                    n.turma_id,
                    n.escola_id,
                    n.ano_letivo,
                    n.turma_disciplina_id,
                    n.conta_para_media_med,
                    n.disciplina_id,
                    n.curso_id,
                    n.classe_id,
                    n.avaliacao_mode,
                    n.avaliacao_modelo_id,
                    n.avaliacao_disciplina_id,
                    n.modelo_excecao_id,
                    n.disciplina_nome,
                    n.disciplina_sigla,
                    n.avaliacao_id,
                    n.avaliacao_nome,
                    n.avaliacao_tipo,
                    n.trimestre,
                    n.avaliacao_peso,
                    n.nota,
                    n.is_isento,
                        CASE
                            WHEN (n.avaliacao_modelo_snapshot IS NOT NULL) THEN
                            CASE
                                WHEN (((n.avaliacao_modelo_snapshot ->> 'tipo'::text) = 'trimestral'::text) AND ((n.avaliacao_modelo_snapshot ->> 'estado'::text) = 'resolvido'::text)) THEN 'CUSTOM'::text
                                WHEN (((n.avaliacao_modelo_snapshot ->> 'tipo'::text) = 'trimestral'::text) AND ((n.avaliacao_modelo_snapshot ->> 'estado'::text) = 'configuracao_legada'::text)) THEN COALESCE((n.avaliacao_modelo_snapshot ->> 'modelo_legado'::text), 'SIMPLIFICADO'::text)
                                ELSE 'DEPOIS'::text
                            END
                            ELSE COALESCE(
                            CASE
                                WHEN ((n.avaliacao_mode = 'custom'::text) AND (n.avaliacao_modelo_id IS NOT NULL)) THEN 'CUSTOM'::text
                                WHEN ((n.avaliacao_mode = 'inherit_disciplina'::text) AND (mb.avaliacao_modelo_id IS NOT NULL)) THEN 'CUSTOM'::text
                                ELSE NULL::text
                            END, cfg.modelo_avaliacao, 'SIMPLIFICADO'::text)
                        END AS modelo_avaliacao,
                    COALESCE(cmc.peso, comp.peso, n.avaliacao_peso, (1)::numeric) AS peso_aplicado,
                        CASE
                            WHEN (n.avaliacao_modelo_snapshot IS NOT NULL) THEN
                            CASE
                                WHEN ((n.avaliacao_modelo_snapshot -> 'formula'::text) ? 'raa_106_26_periods'::text) THEN ((n.avaliacao_modelo_snapshot -> 'formula'::text) || jsonb_build_object('raa_profile', ((n.avaliacao_modelo_snapshot -> 'regras'::text) ->> 'raa_profile'::text)))
                                ELSE (n.avaliacao_modelo_snapshot -> 'formula'::text)
                            END
                            ELSE COALESCE(ma_excecao.formula, ma_curso.formula, ma_global.formula, '{"tipo": "aritmetica_simples", "mt_formula": ["MAC", "NPP", "PT"]}'::jsonb)
                        END AS formula_avaliacao
                   FROM (((((((notas n
                     LEFT JOIN configuracoes cfg ON ((cfg.escola_id = n.escola_id)))
                     LEFT JOIN matriz_base mb ON (((n.avaliacao_modelo_snapshot IS NULL) AND (mb.escola_id = n.escola_id) AND (mb.curso_id = n.curso_id) AND (mb.classe_id = n.classe_id) AND (mb.disciplina_id = n.avaliacao_disciplina_id))))
                     LEFT JOIN modelos_avaliacao ma_excecao ON (((n.avaliacao_modelo_snapshot IS NULL) AND (ma_excecao.id = n.modelo_excecao_id) AND (ma_excecao.escola_id = n.escola_id) AND (ma_excecao.tipo <> 'pap'::text))))
                     LEFT JOIN modelos_avaliacao ma_curso ON (((n.avaliacao_modelo_snapshot IS NULL) AND (ma_curso.escola_id = n.escola_id) AND (ma_curso.curso_id = n.curso_id) AND (ma_curso.is_default IS TRUE) AND (ma_curso.tipo = 'trimestral'::text))))
                     LEFT JOIN modelos_avaliacao ma_global ON (((n.avaliacao_modelo_snapshot IS NULL) AND (ma_global.escola_id = n.escola_id) AND (ma_global.curso_id IS NULL) AND (ma_global.tipo = 'trimestral'::text) AND (((ma_global.id)::text = cfg.modelo_avaliacao) OR (ma_global.nome = cfg.modelo_avaliacao)))))
                     LEFT JOIN componentes_modelo cmc ON (((n.avaliacao_modelo_snapshot IS NULL) AND (cmc.modelo_id =
                        CASE
                            WHEN (n.avaliacao_mode = 'custom'::text) THEN n.avaliacao_modelo_id
                            WHEN (n.avaliacao_mode = 'inherit_disciplina'::text) THEN mb.avaliacao_modelo_id
                            ELSE NULL::uuid
                        END) AND (cmc.ativo IS TRUE) AND (cmc.code = upper(COALESCE(n.avaliacao_tipo, n.avaliacao_nome))))))
                     LEFT JOIN componentes_escola comp ON (((n.avaliacao_modelo_snapshot IS NULL) AND (comp.escola_id = n.escola_id) AND (comp.ativo IS TRUE) AND (comp.code = upper(COALESCE(n.avaliacao_tipo, n.avaliacao_nome))))))
                )
         SELECT calc.escola_id,
            calc.matricula_id,
            calc.aluno_id,
            calc.turma_id,
            calc.ano_letivo,
            calc.disciplina_id,
            calc.disciplina_nome,
            calc.disciplina_sigla,
            calc.trimestre,
            calc.conta_para_media_med,
            jsonb_object_agg(COALESCE(calc.avaliacao_tipo, calc.avaliacao_nome), calc.nota) FILTER (WHERE (COALESCE(calc.avaliacao_tipo, calc.avaliacao_nome) IS NOT NULL)) AS notas_por_tipo,
                CASE
                    WHEN (calc.conta_para_media_med IS FALSE) THEN NULL::numeric
                    WHEN bool_or(calc.is_isento) THEN NULL::numeric
                    WHEN (count(calc.nota) FILTER (WHERE (calc.nota IS NOT NULL)) = 0) THEN NULL::numeric
                    WHEN (calc.modelo_avaliacao = 'DEPOIS'::text) THEN NULL::numeric
                    ELSE calcular_media_trimestral(jsonb_object_agg(COALESCE(calc.avaliacao_tipo, calc.avaliacao_nome), calc.nota) FILTER (WHERE (COALESCE(calc.avaliacao_tipo, calc.avaliacao_nome) IS NOT NULL)), calc.formula_avaliacao)
                END AS nota_final,
            calc.formula_avaliacao,
                CASE
                    WHEN (calc.conta_para_media_med IS FALSE) THEN 'NAO_CONTA'::text
                    WHEN bool_or(calc.is_isento) THEN 'ISENTO'::text
                    WHEN (calc.modelo_avaliacao = 'DEPOIS'::text) THEN 'PENDENTE_CONFIG'::text
                    ELSE NULL::text
                END AS status,
            ((calc.modelo_avaliacao = 'DEPOIS'::text) AND (calc.conta_para_media_med IS TRUE)) AS needs_config,
                CASE
                    WHEN (calc.conta_para_media_med IS FALSE) THEN (0)::bigint
                    WHEN bool_or(calc.is_isento) THEN (0)::bigint
                    ELSE count(calc.avaliacao_id) FILTER (WHERE (calc.avaliacao_id IS NOT NULL))
                END AS total_avaliacoes,
                CASE
                    WHEN (calc.conta_para_media_med IS FALSE) THEN (0)::bigint
                    WHEN bool_or(calc.is_isento) THEN (0)::bigint
                    ELSE count(calc.nota) FILTER (WHERE (calc.nota IS NOT NULL))
                END AS total_notas,
                CASE
                    WHEN (calc.conta_para_media_med IS FALSE) THEN (0)::bigint
                    WHEN bool_or(calc.is_isento) THEN (0)::bigint
                    WHEN (count(calc.avaliacao_id) FILTER (WHERE (calc.avaliacao_id IS NOT NULL)) = 0) THEN (1)::bigint
                    ELSE GREATEST((count(calc.avaliacao_id) FILTER (WHERE (calc.avaliacao_id IS NOT NULL)) - count(calc.nota) FILTER (WHERE (calc.nota IS NOT NULL))), (0)::bigint)
                END AS missing_count,
                CASE
                    WHEN (calc.conta_para_media_med IS FALSE) THEN false
                    WHEN bool_or(calc.is_isento) THEN false
                    WHEN (count(calc.nota) FILTER (WHERE (calc.nota IS NOT NULL)) = 0) THEN true
                    ELSE (count(calc.nota) FILTER (WHERE (calc.nota IS NOT NULL)) < count(calc.avaliacao_id) FILTER (WHERE (calc.avaliacao_id IS NOT NULL)))
                END AS has_missing
           FROM calc
          GROUP BY calc.escola_id, calc.matricula_id, calc.aluno_id, calc.turma_id, calc.ano_letivo, calc.disciplina_id, calc.disciplina_nome, calc.disciplina_sigla, calc.trimestre, calc.modelo_avaliacao, calc.conta_para_media_med, calc.formula_avaliacao
        ), summarized AS (
         SELECT r.escola_id,
            r.matricula_id,
            r.aluno_id,
            r.turma_id,
            r.ano_letivo,
            r.disciplina_id,
            r.disciplina_nome,
            r.disciplina_sigla,
            r.trimestre,
            r.conta_para_media_med,
            r.notas_por_tipo,
            r.nota_final,
            r.formula_avaliacao,
            r.status,
            r.needs_config,
            r.total_avaliacoes,
            r.total_notas,
            r.missing_count,
            r.has_missing,
            internal.raa_general_period_summary_v1(r.formula_avaliacao, (r.trimestre)::integer, r.notas_por_tipo) AS period_summary
           FROM raw r
        ), scored AS (
         SELECT s.escola_id,
            s.matricula_id,
            s.aluno_id,
            s.turma_id,
            s.ano_letivo,
            s.disciplina_id,
            s.disciplina_nome,
            s.disciplina_sigla,
            s.trimestre,
            s.conta_para_media_med,
            s.notas_por_tipo,
            s.nota_final,
            s.formula_avaliacao,
            s.status,
            s.needs_config,
            s.total_avaliacoes,
            s.total_notas,
            s.missing_count,
            s.has_missing,
            s.period_summary,
                CASE
                    WHEN ((s.period_summary IS NOT NULL) AND (s.conta_para_media_med IS TRUE) AND (s.status IS DISTINCT FROM 'ISENTO'::text)) THEN ((s.period_summary ->> 'score'::text))::numeric
                    ELSE NULL::numeric
                END AS raw_period_score
           FROM summarized s
        ), projected AS (
         SELECT s.escola_id,
            s.matricula_id,
            s.aluno_id,
            s.turma_id,
            s.ano_letivo,
            s.disciplina_id,
            s.disciplina_nome,
            s.disciplina_sigla,
            s.trimestre,
            s.conta_para_media_med,
            s.notas_por_tipo,
            s.nota_final,
            s.formula_avaliacao,
            s.status,
            s.needs_config,
            s.total_avaliacoes,
            s.total_notas,
            s.missing_count,
            s.has_missing,
            s.period_summary,
            s.raw_period_score,
            count(s.raw_period_score) OVER w AS complete_periods,
            count(*) OVER w AS period_rows,
            avg(s.raw_period_score) OVER w AS year_score
           FROM scored s
          WINDOW w AS (PARTITION BY s.escola_id, s.matricula_id, s.disciplina_id)
        )
 SELECT escola_id,
    matricula_id,
    aluno_id,
    turma_id,
    ano_letivo,
    disciplina_id,
    disciplina_nome,
    disciplina_sigla,
    trimestre,
    conta_para_media_med,
        CASE
            WHEN (period_summary IS NULL) THEN notas_por_tipo
            ELSE (period_summary -> 'notes'::text)
        END AS notas_por_tipo,
        CASE
            WHEN (period_summary IS NULL) THEN nota_final
            WHEN ((conta_para_media_med IS FALSE) OR (status = 'ISENTO'::text)) THEN NULL::numeric
            WHEN ((trimestre = 3) AND ((formula_avaliacao ->> 'raa_profile'::text) = 'exam_class'::text)) THEN
            CASE
                WHEN ((complete_periods = 3) AND (period_rows = 3)) THEN round(year_score, 0)
                ELSE NULL::numeric
            END
            ELSE raw_period_score
        END AS nota_final,
    status,
    needs_config,
        CASE
            WHEN ((period_summary IS NULL) OR (conta_para_media_med IS FALSE) OR (status = 'ISENTO'::text)) THEN total_avaliacoes
            ELSE ((period_summary ->> 'expected'::text))::bigint
        END AS total_avaliacoes,
        CASE
            WHEN ((period_summary IS NULL) OR (conta_para_media_med IS FALSE) OR (status = 'ISENTO'::text)) THEN total_notas
            ELSE ((period_summary ->> 'recorded'::text))::bigint
        END AS total_notas,
        CASE
            WHEN ((period_summary IS NULL) OR (conta_para_media_med IS FALSE) OR (status = 'ISENTO'::text)) THEN missing_count
            ELSE ((period_summary ->> 'missing'::text))::bigint
        END AS missing_count,
        CASE
            WHEN ((period_summary IS NULL) OR (conta_para_media_med IS FALSE) OR (status = 'ISENTO'::text)) THEN has_missing
            ELSE (((period_summary ->> 'missing'::text))::integer > 0)
        END AS has_missing
   FROM projected;
CREATE UNIQUE INDEX ux_mv_boletim_por_matricula
ON internal.mv_boletim_por_matricula(escola_id,matricula_id,disciplina_id,trimestre);
