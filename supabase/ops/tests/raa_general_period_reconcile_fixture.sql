-- Disposable synthetic PG17 fixture. Exact production snapshot guard;
-- synthetic regime and tenant RLS are NOT real JWT homologation.
CREATE TABLE public.anos_letivos(id uuid primary key,escola_id uuid,ano int,ativo boolean);
CREATE TABLE public.cursos(id uuid primary key,escola_id uuid,curriculum_key text,tipo text);
CREATE TABLE public.classes(id uuid primary key,escola_id uuid,numero int);
CREATE TABLE public.turmas(id uuid primary key,escola_id uuid,ano_letivo_id uuid,ano_letivo int,curso_id uuid,classe_id uuid,status_fecho text,status_validacao text);
CREATE TABLE public.curso_matriz(id uuid primary key,escola_id uuid,disciplina_id uuid,carga_horaria int,carga_horaria_semanal int);
CREATE TABLE public.turma_disciplinas(id uuid primary key,escola_id uuid,turma_id uuid,curso_matriz_id uuid,avaliacao_modelo_snapshot jsonb,modelo_avaliacao_id uuid,periodos_ativos int[],carga_horaria_semanal int);
CREATE TABLE public.school_education_offerings(id uuid,escola_id uuid,course_id uuid);
CREATE TABLE public.avaliacoes(id uuid primary key,escola_id uuid,turma_disciplina_id uuid,ano_letivo int,trimestre int,tipo text,periodo_letivo_id uuid);
CREATE TABLE public.notas(id uuid primary key,escola_id uuid,avaliacao_id uuid,matricula_id uuid,valor numeric,is_isento boolean);
CREATE TABLE public.lancamentos(avaliacao_id uuid,escola_id uuid);
CREATE TABLE public.notas_avaliacoes(avaliacao_id uuid);
CREATE TABLE public.pauta_conclusoes(escola_id uuid,turma_disciplina_id uuid);
CREATE TABLE public.exame_resultados(escola_id uuid,turma_disciplina_id uuid);
CREATE TABLE public.pautas_oficiais(escola_id uuid,turma_id uuid);
CREATE TABLE public.historico_anos(escola_id uuid,turma_id uuid,ano_letivo_id uuid);
CREATE TABLE public.historico_snapshot_locks(escola_id uuid,matricula_id uuid,ano_letivo_id uuid);
CREATE TABLE public.matriculas(id uuid primary key,escola_id uuid,turma_id uuid,session_id uuid,ano_letivo int);
CREATE TABLE public.periodos_letivos(id uuid,escola_id uuid,ano_letivo_id uuid,tipo text,numero int,offering_id uuid,trava_notas_em timestamptz,data_inicio date,data_fim date);
-- Exact canonical grade-window semantics; dates are synthetic and relative
-- to Luanda to avoid time-dependent fixture failures.
CREATE FUNCTION public.academic_grade_deadline(p_end date,p_lock timestamptz)
RETURNS timestamptz LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path='' AS $deadline$
  SELECT CASE WHEN p_end IS NULL THEN NULL
    ELSE least(((p_end+1)::timestamp AT TIME ZONE 'Africa/Luanda'),p_lock) END;
$deadline$;
CREATE FUNCTION public.academic_grade_window_state(p_start date,p_end date,p_lock timestamptz,p_at timestamptz)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path='' AS $window$
  SELECT CASE
    WHEN p_start IS NULL OR p_end IS NULL OR p_start>p_end OR p_at IS NULL THEN 'unconfigured'
    WHEN (p_at AT TIME ZONE 'Africa/Luanda')::date<p_start THEN 'future'
    WHEN p_at>=public.academic_grade_deadline(p_end,p_lock)
      THEN CASE WHEN p_lock IS NOT NULL AND p_lock<=p_at THEN 'locked' ELSE 'past' END
    ELSE 'current' END;
$window$;
CREATE TABLE public.escola_auditoria(escola_id uuid,acao text,mensagem text,dados jsonb);
CREATE FUNCTION public.fixture_uuid(p int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('raa-synthetic-'||p)::uuid $$;
CREATE FUNCTION public.resolve_regime_academico(p uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('nivel_ensino','secundario','escala','quantitativa_secundario','classe_num',c.numero,
 'codigo_regime',CASE WHEN cu.tipo='tecnico' THEN 'tecnico' WHEN c.numero=12 THEN '12_classe' ELSE 'transicao' END,
 'subsistema',CASE WHEN cu.tipo='tecnico' THEN 'tecnico_profissional' ELSE 'ensino_geral' END,
 'eh_classe_exame',c.numero=12 AND cu.tipo<>'tecnico','formula_mfd',jsonb_build_object('peso_percurso',0.5,'peso_exame',0.5))
 FROM public.turmas t JOIN public.classes c ON c.id=t.classe_id JOIN public.cursos cu ON cu.id=t.curso_id WHERE t.id=p
$$;
CREATE OR REPLACE FUNCTION internal.raa_offering_snapshot_guard_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
 IF OLD.avaliacao_modelo_snapshot IS NOT NULL AND (NEW.escola_id,NEW.turma_id) IS DISTINCT FROM (OLD.escola_id,OLD.turma_id)
 THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF OLD.avaliacao_modelo_snapshot IS NOT NULL AND NEW.curso_matriz_id IS DISTINCT FROM OLD.curso_matriz_id
 AND NOT EXISTS(SELECT 1 FROM public.curso_matriz om JOIN public.curso_matriz nm ON nm.id=NEW.curso_matriz_id AND nm.escola_id=om.escola_id
 WHERE om.id=OLD.curso_matriz_id AND om.escola_id=OLD.escola_id
 AND (to_jsonb(om)-ARRAY['id','curso_curriculo_id','created_at','ordem']) IS NOT DISTINCT FROM (to_jsonb(nm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
 THEN
  IF current_user='klasse_curriculum_writer'
   AND (to_jsonb(NEW)-ARRAY['curso_matriz_id','carga_horaria_semanal']) IS NOT DISTINCT FROM (to_jsonb(OLD)-ARRAY['curso_matriz_id','carga_horaria_semanal'])
   AND internal.curriculum_load_rebind_allowed_v1(OLD.escola_id,OLD.id,NEW.curso_matriz_id)
   AND NEW.carga_horaria_semanal IS NOT DISTINCT FROM
    (SELECT CASE WHEN (o.carga_horaria,o.carga_horaria_semanal) IS DISTINCT FROM (m.carga_horaria,m.carga_horaria_semanal) THEN m.carga_horaria_semanal ELSE OLD.carga_horaria_semanal END FROM public.curso_matriz m JOIN public.curso_matriz o ON o.id=OLD.curso_matriz_id AND o.escola_id=m.escola_id WHERE m.escola_id=OLD.escola_id AND m.id=NEW.curso_matriz_id)
  THEN
   -- Evaluation identity and frozen snapshot are unchanged. Continue to
   -- the original snapshot/model immutability checks below.
   NULL;
  ELSE
  IF current_user<>'klasse_curriculum_writer'
   OR (to_jsonb(NEW)-'curso_matriz_id') IS DISTINCT FROM (to_jsonb(OLD)-'curso_matriz_id')
  THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF internal.language_transition_assert_pair_v1(OLD.escola_id,OLD.id,NEW.curso_matriz_id) IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
  END IF;
 END IF;
 IF NEW.avaliacao_modelo_snapshot IS DISTINCT FROM OLD.avaliacao_modelo_snapshot
 OR (OLD.avaliacao_modelo_snapshot IS NOT NULL AND NEW.modelo_avaliacao_id IS DISTINCT FROM OLD.modelo_avaliacao_id) THEN
  IF current_user NOT IN ('anon','authenticated','service_role')
   AND (OLD.avaliacao_modelo_snapshot IS NULL OR OLD.avaliacao_modelo_snapshot->>'estado' IN ('pendente_modelo','pendente_vinculo'))
   AND NEW.avaliacao_modelo_snapshot->>'tipo'='estagio' AND NEW.avaliacao_modelo_snapshot->>'estado'='resolvido'
   AND NEW.modelo_avaliacao_id::text=NEW.avaliacao_modelo_snapshot->>'modelo_id'
   AND (NEW.escola_id,NEW.turma_id,NEW.curso_matriz_id,NEW.id) IS NOT DISTINCT FROM (OLD.escola_id,OLD.turma_id,OLD.curso_matriz_id,OLD.id)
   AND NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=OLD.escola_id AND a.turma_disciplina_id=OLD.id)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $function$;
CREATE TRIGGER raa_offering_snapshot_guard_v1 BEFORE UPDATE ON public.turma_disciplinas FOR EACH ROW EXECUTE FUNCTION internal.raa_offering_snapshot_guard_v1();
DO $$ BEGIN IF md5(pg_get_functiondef('internal.raa_offering_snapshot_guard_v1()'::regprocedure))<>'e219a54ecc075df6a45a073030a79856' THEN RAISE EXCEPTION 'FIXTURE_GUARD_DIGEST_MISMATCH'; END IF; END $$;
INSERT INTO public.anos_letivos VALUES(fixture_uuid(11),fixture_uuid(1),2026,true),(fixture_uuid(12),fixture_uuid(2),2026,true);
INSERT INTO public.cursos VALUES(fixture_uuid(21),fixture_uuid(1),'esg_puniv_cej','puniv'),(fixture_uuid(22),fixture_uuid(1),'tec_comunicacao_social','tecnico'),(fixture_uuid(23),fixture_uuid(2),'esg_puniv_cfb','puniv');
INSERT INTO public.classes VALUES(fixture_uuid(31),fixture_uuid(1),10),(fixture_uuid(32),fixture_uuid(1),11),(fixture_uuid(33),fixture_uuid(1),12),(fixture_uuid(34),fixture_uuid(1),13),(fixture_uuid(35),fixture_uuid(2),10);
INSERT INTO public.turmas VALUES
 (fixture_uuid(41),fixture_uuid(1),fixture_uuid(11),2026,fixture_uuid(21),fixture_uuid(31),'ABERTO','ativo'),
 (fixture_uuid(42),fixture_uuid(1),fixture_uuid(11),2026,fixture_uuid(21),fixture_uuid(32),'ABERTO','ativo'),
 (fixture_uuid(43),fixture_uuid(1),fixture_uuid(11),2026,fixture_uuid(21),fixture_uuid(33),'ABERTO','ativo'),
 (fixture_uuid(44),fixture_uuid(1),fixture_uuid(11),2026,fixture_uuid(21),fixture_uuid(33),'ABERTO','arquivado'),
 (fixture_uuid(45),fixture_uuid(1),fixture_uuid(11),2026,fixture_uuid(22),fixture_uuid(34),'ABERTO','ativo'),
 (fixture_uuid(46),fixture_uuid(2),fixture_uuid(12),2026,fixture_uuid(23),fixture_uuid(35),'ABERTO','ativo');
INSERT INTO public.turma_disciplinas SELECT fixture_uuid(1000+g),fixture_uuid(CASE WHEN g=272 THEN 2 ELSE 1 END),
 fixture_uuid(CASE WHEN g<=84 THEN 41 WHEN g<=194 THEN 42 WHEN g<=249 THEN 43 WHEN g<=260 THEN 44 WHEN g<=271 THEN 45 ELSE 46 END),
 fixture_uuid(2000+g),'{"version":1,"tipo":"trimestral","estado":"configuracao_legada","formula":{"tipo":"aritmetica_simples","mt_formula":["MAC","NPP","PT"]}}',NULL,ARRAY[1,2,3],3 FROM generate_series(1,272) g;
INSERT INTO public.curso_matriz SELECT curso_matriz_id,escola_id,fixture_uuid(5000+row_number() OVER ()::int),100,3 FROM public.turma_disciplinas;
INSERT INTO public.periodos_letivos SELECT fixture_uuid(3000+s*10+g),fixture_uuid(s),fixture_uuid(10+s),'TRIMESTRE',g,NULL,now()+interval '1 day',(now() AT TIME ZONE 'Africa/Luanda')::date-1,(now() AT TIME ZONE 'Africa/Luanda')::date+1 FROM generate_series(1,2) s CROSS JOIN generate_series(1,3) g;
GRANT USAGE ON SCHEMA internal TO authenticated;
GRANT SELECT,UPDATE ON public.turma_disciplinas TO authenticated;
ALTER TABLE public.turma_disciplinas ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_tenant ON public.turma_disciplinas TO authenticated USING (escola_id::text=current_setting('fixture.school',true)) WITH CHECK (escola_id::text=current_setting('fixture.school',true));
SET ROLE authenticated;
SELECT set_config('fixture.school',fixture_uuid(1)::text,false);
DO $$ DECLARE affected int; BEGIN
 BEGIN UPDATE public.turma_disciplinas SET avaliacao_modelo_snapshot='{}' WHERE id=fixture_uuid(1001);
 RAISE EXCEPTION 'FIXTURE_DIRECT_MODEL_REWRITE_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
 UPDATE public.turma_disciplinas SET avaliacao_modelo_snapshot='{}' WHERE id=fixture_uuid(1272);
 GET DIAGNOSTICS affected=ROW_COUNT;
 IF affected<>0 THEN RAISE EXCEPTION 'FIXTURE_CROSS_TENANT_UPDATE'; END IF;
END $$;
RESET ROLE;
