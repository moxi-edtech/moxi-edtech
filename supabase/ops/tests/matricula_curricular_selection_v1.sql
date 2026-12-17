-- Disposable PG17. Real candidate, minimal synthetic tables/auth helpers.
\set ON_ERROR_STOP on
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA internal; CREATE SCHEMA klasse_private;
GRANT USAGE ON SCHEMA klasse_private,auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.test.actor',true),'')::uuid $$;
CREATE FUNCTION internal.student_private_access_v1(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT $1='00000000-0000-0000-0000-000000000010'::uuid AND auth.uid()='00000000-0000-0000-0000-000000000001'::uuid $$;
CREATE FUNCTION internal.klasse_grade_portal_owner(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT $1='00000000-0000-0000-0000-000000000010'::uuid AND $2='00000000-0000-0000-0000-000000000020'::uuid AND auth.uid()='00000000-0000-0000-0000-000000000002'::uuid $$;
CREATE FUNCTION internal.klasse_grade_teacher(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT $1='00000000-0000-0000-0000-000000000010'::uuid AND $2 IN ('00000000-0000-0000-0000-000000000071'::uuid,'00000000-0000-0000-0000-000000000072'::uuid) AND auth.uid()='00000000-0000-0000-0000-000000000003'::uuid $$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ativo boolean);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,session_id uuid,ano_letivo_id uuid,classe_id uuid,curso_id uuid,status_validacao text,status_fecho text);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,session_id uuid,ativo boolean,status text);
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY,escola_id uuid,nome text);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,curso_curriculo_id uuid,disciplina_id uuid,classe_id uuid,curso_id uuid,obrigatoria boolean,ativo boolean);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,curso_matriz_id uuid);
CREATE TABLE public.audit_logs(escola_id uuid,user_id uuid,actor_id uuid,portal text,acao text,tabela text,registro_id text,action text,entity text,entity_id text,before jsonb,after jsonb);
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY,escola_id uuid,turma_disciplina_id uuid);
CREATE TABLE public.aulas(id uuid PRIMARY KEY,escola_id uuid,turma_disciplina_id uuid);
CREATE TABLE public.notas(matricula_id uuid,avaliacao_id uuid);
CREATE TABLE public.lancamentos(matricula_id uuid,avaliacao_id uuid);
CREATE TABLE public.notas_avaliacoes(matricula_id uuid,avaliacao_id uuid);
CREATE TABLE public.frequencias(matricula_id uuid,aula_id uuid);
CREATE TABLE public.frequencia_status_periodo(matricula_id uuid);
CREATE TABLE public.exame_resultados(matricula_id uuid);
CREATE TABLE public.historico_anos(matricula_id uuid);
CREATE TABLE public.dependencias_academicas_transicao(matricula_destino_id uuid,matricula_origem_id uuid);
CREATE TABLE public.periodos_letivos(id uuid,escola_id uuid,ano_letivo_id uuid);
CREATE TABLE public.pauta_conclusoes(escola_id uuid,turma_disciplina_id uuid,periodo_letivo_id uuid);
CREATE TABLE public.pautas_oficiais(escola_id uuid,turma_id uuid,periodo_letivo_id uuid,status text);
-- Use short deterministic identities via fixture-only helper.
CREATE FUNCTION public.fid(i int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid $$;
INSERT INTO public.escolas VALUES(public.fid(10)),(public.fid(11));
INSERT INTO public.anos_letivos VALUES(public.fid(30),public.fid(10),true);
INSERT INTO public.turmas VALUES(public.fid(40),public.fid(10),public.fid(30),public.fid(30),public.fid(41),public.fid(42),'ativo','ABERTO');
INSERT INTO public.matriculas VALUES
(public.fid(20),public.fid(10),public.fid(40),public.fid(30),true,'ativo'),
(public.fid(21),public.fid(10),public.fid(40),public.fid(30),true,'ativo');
INSERT INTO public.curso_curriculos VALUES(public.fid(50),public.fid(10),public.fid(30),'published');
INSERT INTO public.disciplinas_catalogo VALUES(public.fid(51),public.fid(10),'Matemática'),(public.fid(52),public.fid(10),'Inglês'),(public.fid(53),public.fid(10),'Francês');
INSERT INTO public.curso_matriz SELECT public.fid(60+i),public.fid(10),public.fid(50),public.fid(50+i),public.fid(41),public.fid(42),i=1,true FROM generate_series(1,3)i;
INSERT INTO public.turma_disciplinas SELECT public.fid(70+i),public.fid(10),public.fid(40),public.fid(60+i) FROM generate_series(1,3)i;
CREATE TABLE IF NOT EXISTS internal.boletim_refresh_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  dirty_version bigint NOT NULL DEFAULT 1 CHECK (dirty_version >= 0),
  refreshed_version bigint NOT NULL DEFAULT 0 CHECK (refreshed_version >= 0),
  last_refreshed_at timestamptz,
  CHECK (refreshed_version <= dirty_version)
);

REVOKE ALL ON TABLE internal.boletim_refresh_state FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO internal.boletim_refresh_state(singleton,dirty_version,refreshed_version)
VALUES (true,1,0)
ON CONFLICT (singleton) DO NOTHING;

-- Changes are transactional: failed academic writes cannot invalidate the MV.
-- A single low-cost UPDATE per SQL statement avoids per-student trigger overhead.
CREATE OR REPLACE FUNCTION internal.mark_boletim_dirty()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  UPDATE internal.boletim_refresh_state
  SET dirty_version = dirty_version + 1
  WHERE singleton;
  RETURN NULL;
END;
$fn$;
REVOKE ALL ON FUNCTION internal.mark_boletim_dirty() FROM PUBLIC, anon, authenticated, service_role;


\ir ../../migration_candidates/matricula_curricular_selection_v1.sql
\ir ../../migration_candidates/matricula_curricular_academic_boundary_v1.sql
CREATE MATERIALIZED VIEW internal.mv_boletim_por_matricula AS SELECT m.id AS matricula_id,o.offering_id FROM public.matriculas m CROSS JOIN LATERAL internal.matricula_curricular_offers_v1(m.escola_id,m.id) o WHERE o.selected;
CREATE UNIQUE INDEX fixture_boletim_idx ON internal.mv_boletim_por_matricula(matricula_id,offering_id);
CREATE OR REPLACE FUNCTION internal.refresh_boletim_if_dirty(p_force boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_dirty bigint;
  v_refreshed bigint;
  v_last_at timestamptz;
BEGIN
  -- Avoid overlapping automatic/maintenance refreshes without locking writes
  -- to academic source tables during the expensive MV operation.
  IF p_force THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(184103, 91);
  ELSIF NOT pg_catalog.pg_try_advisory_xact_lock(184103, 91) THEN
    RETURN 'busy';
  END IF;

  SELECT dirty_version,refreshed_version,last_refreshed_at
  INTO v_dirty,v_refreshed,v_last_at
  FROM internal.boletim_refresh_state
  WHERE singleton;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Boletim change tracking not initialized';
  END IF;

  -- 24h safety reconciliation catches rare operations bypassing normal triggers
  -- (e.g. restore/replication), without hourly writes while the school is idle.
  IF NOT p_force AND v_dirty = v_refreshed
     AND v_last_at IS NOT NULL
     AND v_last_at > pg_catalog.clock_timestamp() - interval '24 hours'
  THEN
    RETURN 'unchanged';
  END IF;

  REFRESH MATERIALIZED VIEW CONCURRENTLY internal.mv_boletim_por_matricula;

  -- Snapshot was taken before REFRESH. If a concurrent academic transaction
  -- committed meanwhile, its version remains higher and the next cron retries.
  UPDATE internal.boletim_refresh_state
  SET refreshed_version = GREATEST(refreshed_version, v_dirty),
      last_refreshed_at = pg_catalog.clock_timestamp()
  WHERE singleton;

  RETURN 'refreshed';
END;
$fn$;
REVOKE ALL ON FUNCTION internal.refresh_boletim_if_dirty(boolean)
FROM PUBLIC,anon,authenticated,service_role;


SET ROLE authenticated;
SELECT set_config('request.test.actor',public.fid(1)::text,false);
DO $$ BEGIN
 BEGIN PERFORM public.matricula_curricular_set_v1(public.fid(10),public.fid(20),NULL,ARRAY[public.fid(72)]); RAISE EXCEPTION 'GATE_OPEN'; EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 IF (public.matricula_curricular_get_v1(public.fid(10),public.fid(20))->>'enabled')::boolean THEN RAISE EXCEPTION 'GATE_OPEN'; END IF;
END $$;
RESET ROLE;
-- Enable only in the isolated fixture, never in production.
CREATE OR REPLACE FUNCTION internal.matricula_curricular_enabled_v1() RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT true $$;
SET ROLE authenticated;
DO $$ DECLARE r jsonb; v uuid; BEGIN
 BEGIN PERFORM public.matricula_curricular_set_v1(public.fid(10),public.fid(20),NULL,ARRAY[public.fid(71)]); RAISE EXCEPTION 'REQUIRED_OFFER_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
 r:=public.matricula_curricular_set_v1(public.fid(10),public.fid(20),NULL,ARRAY[public.fid(72)]);
 v:=(r->>'revision')::uuid;
 IF (SELECT count(*) FROM jsonb_array_elements(r->'items') i WHERE (i->>'selected')::boolean)<>2 THEN RAISE EXCEPTION 'SELECTION_INCORRECT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'items') i WHERE i->>'offering_id'=public.fid(71)::text AND (i->>'selected')::boolean) THEN RAISE EXCEPTION 'MANDATORY_EXCLUDED'; END IF;
 IF (public.matricula_curricular_set_v1(public.fid(10),public.fid(20),v,ARRAY[public.fid(72)])->>'revision')::uuid<>v THEN RAISE EXCEPTION 'RETRY_MUTATED'; END IF;
 BEGIN PERFORM public.matricula_curricular_set_v1(public.fid(10),public.fid(20),NULL,ARRAY[public.fid(73)]); RAISE EXCEPTION 'STALE_REVISION'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.matricula_curricular_get_v1(public.fid(11),public.fid(20)); RAISE EXCEPTION 'FOREIGN_SCHOOL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.test.actor',public.fid(2)::text,false);
DO $$ BEGIN
 IF (SELECT count(*) FROM jsonb_array_elements(public.matricula_curricular_get_v1(public.fid(10),public.fid(20))->'items') i WHERE (i->>'selected')::boolean)<>2 THEN RAISE EXCEPTION 'PORTAL_SELECTION_WRONG'; END IF;
 BEGIN PERFORM public.matricula_curricular_get_v1(public.fid(10),public.fid(21)); RAISE EXCEPTION 'FOREIGN_STUDENT'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.matricula_curricular_set_v1(public.fid(10),public.fid(20),NULL,'{}'); RAISE EXCEPTION 'STUDENT_WRITE'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.test.actor',public.fid(3)::text,false);
DO $$ BEGIN
 IF public.professor_curricular_roster_v1(public.fid(10),public.fid(72),ARRAY[public.fid(20),public.fid(21)]) IS DISTINCT FROM ARRAY[public.fid(20),public.fid(21)] THEN RAISE EXCEPTION 'TEACHER_LEGACY_OR_SELECTED_LOST'; END IF;
 BEGIN PERFORM public.professor_curricular_roster_v1(public.fid(10),public.fid(73),ARRAY[public.fid(20)]); RAISE EXCEPTION 'UNASSIGNED_TEACHER'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO public.avaliacoes VALUES(public.fid(81),public.fid(10),public.fid(72)),(public.fid(82),public.fid(10),public.fid(73));
INSERT INTO public.aulas VALUES(public.fid(91),public.fid(10),public.fid(72)),(public.fid(92),public.fid(10),public.fid(73));
DO $$ BEGIN
 IF internal.matricula_curricular_eligible_v1(public.fid(10),public.fid(20),public.fid(73)) THEN RAISE EXCEPTION 'UNSELECTED_ELIGIBLE'; END IF;
 IF NOT internal.matricula_curricular_eligible_v1(public.fid(10),public.fid(21),public.fid(73)) THEN RAISE EXCEPTION 'LEGACY_REGRESSION'; END IF;
 BEGIN INSERT INTO public.notas VALUES(public.fid(20),public.fid(82)); RAISE EXCEPTION 'UNSELECTED_GRADE'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.lancamentos VALUES(public.fid(20),public.fid(82)); RAISE EXCEPTION 'UNSELECTED_LEDGER'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.notas_avaliacoes VALUES(public.fid(20),public.fid(82)); RAISE EXCEPTION 'UNSELECTED_MIRROR'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.frequencias VALUES(public.fid(20),public.fid(92)); RAISE EXCEPTION 'UNSELECTED_ATTENDANCE'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.frequencias VALUES(public.fid(20),NULL); RAISE EXCEPTION 'UNKNOWN_LESSON'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN UPDATE public.matriculas SET turma_id=public.fid(99) WHERE id=public.fid(20); RAISE EXCEPTION 'UNRECONCILED_MOVE'; EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO public.notas VALUES(public.fid(20),public.fid(81));
 INSERT INTO public.frequencias VALUES(public.fid(20),public.fid(91));
 INSERT INTO public.notas VALUES(public.fid(21),public.fid(82));
 INSERT INTO public.frequencias VALUES(public.fid(21),public.fid(92));
END $$;
SELECT 'CURRICULAR_EVIDENCE_BOUNDARY_FIXTURE_PASSED';
SELECT set_config('request.test.actor',public.fid(1)::text,false);
SET ROLE authenticated;
DO $$ DECLARE v uuid; BEGIN
 v:=(public.matricula_curricular_get_v1(public.fid(10),public.fid(20))->>'revision')::uuid;
 BEGIN PERFORM public.matricula_curricular_set_v1(public.fid(10),public.fid(20),v,ARRAY[public.fid(73)]); RAISE EXCEPTION 'EVIDENCE_CHANGED'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.audit_logs)<>1 OR (SELECT count(*) FROM internal.matricula_curricular_opcoes)<>2 THEN RAISE EXCEPTION 'AUDIT_OR_ATOMICITY'; END IF;
 IF has_table_privilege('authenticated','internal.matricula_curricular_opcoes','SELECT') OR has_table_privilege('authenticated','internal.matricula_curricular_opcoes','INSERT') THEN RAISE EXCEPTION 'DIRECT_ACCESS'; END IF;
END $$;
SELECT 'MATRICULA_CURRICULAR_SELECTION_FIXTURE_PASSED';

-- Existing dirty version is advanced by option DML; refresh uses existing
-- production function on a reduced eligibility-only fixture MV.
DO $$ DECLARE dirty bigint; refreshed bigint; BEGIN
 SELECT dirty_version,refreshed_version INTO dirty,refreshed FROM internal.boletim_refresh_state WHERE singleton;
 IF dirty<=refreshed THEN RAISE EXCEPTION 'SELECTION_DID_NOT_INVALIDATE'; END IF;
 IF (public.matricula_curricular_get_v1(public.fid(10),public.fid(20))->>'boletim_ready')::boolean THEN RAISE EXCEPTION 'STALE_VIEW_READY'; END IF;
 IF internal.refresh_boletim_if_dirty() <> 'refreshed' THEN RAISE EXCEPTION 'REFRESH_FAILED'; END IF;
 IF NOT (public.matricula_curricular_get_v1(public.fid(10),public.fid(20))->>'boletim_ready')::boolean THEN RAISE EXCEPTION 'FRESH_VIEW_NOT_READY'; END IF;
 IF EXISTS(SELECT 1 FROM internal.mv_boletim_por_matricula WHERE matricula_id=public.fid(20) AND offering_id=public.fid(73)) THEN RAISE EXCEPTION 'STALE_UNSELECTED_OFFER'; END IF;
 IF internal.refresh_boletim_if_dirty() <> 'unchanged' THEN RAISE EXCEPTION 'DUPLICATE_REFRESH'; END IF;
END $$;
SELECT 'CURRICULAR_REFRESH_FIXTURE_PASSED';

-- Separate enrollment without academic evidence; remap exact matrix identities.
INSERT INTO public.turmas VALUES(public.fid(44),public.fid(10),public.fid(30),public.fid(30),public.fid(41),public.fid(42),'ativo','ABERTO'),
(public.fid(45),public.fid(10),public.fid(30),public.fid(30),public.fid(41),public.fid(42),'ativo','ABERTO');
INSERT INTO public.turma_disciplinas SELECT public.fid(100+i),public.fid(10),public.fid(44),public.fid(60+i) FROM generate_series(1,3)i;
INSERT INTO public.turma_disciplinas VALUES(public.fid(111),public.fid(10),public.fid(45),public.fid(61));
INSERT INTO public.matriculas VALUES(public.fid(22),public.fid(10),public.fid(40),public.fid(30),true,'ativo');
SELECT set_config('request.test.actor',public.fid(1)::text,false);
DO $$ DECLARE r jsonb; v uuid; BEGIN
 r:=public.matricula_curricular_set_v1(public.fid(10),public.fid(22),NULL,ARRAY[public.fid(72)]);
 v:=(r->>'revision')::uuid;
 BEGIN UPDATE public.matriculas SET turma_id=public.fid(45) WHERE id=public.fid(22); RAISE EXCEPTION 'INCOMPATIBLE_TRANSFER'; EXCEPTION WHEN check_violation THEN NULL; END;
 IF (public.matricula_curricular_get_v1(public.fid(10),public.fid(22))->>'revision')::uuid<>v THEN RAISE EXCEPTION 'FAILED_MOVE_CHANGED_REVISION'; END IF;
 UPDATE public.matriculas SET turma_id=public.fid(44) WHERE id=public.fid(22);
 r:=public.matricula_curricular_get_v1(public.fid(10),public.fid(22));
 IF (r->>'revision')::uuid=v OR NOT internal.matricula_curricular_eligible_v1(public.fid(10),public.fid(22),public.fid(102))
 OR internal.matricula_curricular_eligible_v1(public.fid(10),public.fid(22),public.fid(103)) THEN RAISE EXCEPTION 'TRANSFER_SELECTION_LOST'; END IF;
END $$;
INSERT INTO public.periodos_letivos VALUES(public.fid(95),public.fid(10),public.fid(30));
INSERT INTO public.pautas_oficiais VALUES(public.fid(10),public.fid(44),public.fid(95),'PROCESSING');
DO $$ DECLARE v uuid; BEGIN
 v:=(public.matricula_curricular_get_v1(public.fid(10),public.fid(22))->>'revision')::uuid;
 BEGIN PERFORM public.matricula_curricular_set_v1(public.fid(10),public.fid(22),v,ARRAY[public.fid(103)]); RAISE EXCEPTION 'EDIT_DURING_PUBLICATION'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN UPDATE public.matriculas SET turma_id=public.fid(40) WHERE id=public.fid(22); RAISE EXCEPTION 'MOVE_DURING_PUBLICATION'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SELECT 'CURRICULAR_TRANSFER_AND_PUBLICATION_RESERVATION_PASSED';

-- Reuse the exact roster RPC for historical grade-sheet readers.
\ir ../../migration_candidates/matricula_curricular_roster_history_v1.sql
INSERT INTO public.matriculas VALUES(public.fid(123),public.fid(10),public.fid(40),public.fid(30),true,'ativo');
SELECT set_config('request.test.actor',public.fid(1)::text,false);
SET ROLE authenticated;
SELECT public.matricula_curricular_set_v1(public.fid(10),public.fid(123),NULL,ARRAY[public.fid(73)]);
RESET ROLE;
UPDATE public.matriculas SET ativo=false,status='concluido' WHERE id IN(public.fid(20),public.fid(21),public.fid(123));
SELECT set_config('request.test.actor',public.fid(3)::text,false);
SET ROLE authenticated;
DO $history_test$ BEGIN
 IF public.professor_curricular_roster_v1(public.fid(10),public.fid(72),ARRAY[public.fid(20),public.fid(21),public.fid(123)]) IS DISTINCT FROM ARRAY[public.fid(20),public.fid(21)] THEN RAISE EXCEPTION 'CURRICULAR_HISTORICAL_ROSTER_SCOPE'; END IF;
 BEGIN PERFORM public.professor_curricular_roster_v1(public.fid(10),public.fid(73),ARRAY[public.fid(123)]); RAISE EXCEPTION 'UNASSIGNED_HISTORICAL_ROSTER'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $history_test$;
RESET ROLE;
SELECT 'CURRICULAR_HISTORICAL_ROSTER_FIXTURE_PASSED';
