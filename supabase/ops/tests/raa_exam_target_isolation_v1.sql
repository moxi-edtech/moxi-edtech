-- Disposable database only. Minimal schema, synthetic auth/grades and sync sink.
\set ON_ERROR_STOP on
CREATE SCHEMA internal;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY, escola_id uuid NOT NULL, ano integer NOT NULL);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY, escola_id uuid NOT NULL, aluno_id uuid NOT NULL, turma_id uuid NOT NULL, session_id uuid NOT NULL, ano_letivo integer NOT NULL, status text NOT NULL, origem_transicao_matricula_id uuid);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY, escola_id uuid NOT NULL, disciplina_id uuid, avaliacao_disciplina_id uuid);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY, escola_id uuid NOT NULL, turma_id uuid NOT NULL, curso_matriz_id uuid NOT NULL, avaliacao_disciplina_id uuid);
CREATE TABLE public.dependencias_academicas_transicao(id uuid PRIMARY KEY);
CREATE TABLE public.exame_sessoes(id uuid PRIMARY KEY, escola_id uuid NOT NULL, turma_id uuid, ano_letivo_id uuid NOT NULL, estado text NOT NULL, tipo text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.exame_componentes(id uuid PRIMARY KEY, escola_id uuid NOT NULL, exame_sessao_id uuid NOT NULL, peso numeric NOT NULL, nota_max numeric NOT NULL);
CREATE TABLE public.exame_resultados(id uuid PRIMARY KEY, escola_id uuid NOT NULL, exame_sessao_id uuid NOT NULL, exame_componente_id uuid NOT NULL, matricula_id uuid NOT NULL REFERENCES public.matriculas, aluno_id uuid NOT NULL, turma_disciplina_id uuid REFERENCES public.turma_disciplinas, estado text NOT NULL, nota numeric, lancado_por uuid, UNIQUE(exame_sessao_id,exame_componente_id,matricula_id,turma_disciplina_id));
ALTER TABLE public.exame_resultados ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.exame_resultados TO authenticated;
CREATE POLICY fixture_read ON public.exame_resultados FOR SELECT TO authenticated USING(true);
CREATE POLICY fixture_insert ON public.exame_resultados FOR INSERT TO authenticated WITH CHECK(true);
CREATE TABLE public.fixture_percurso(matricula_id uuid, disciplina_id uuid, nota numeric, PRIMARY KEY(matricula_id,disciplina_id));
CREATE TABLE public.fixture_regime(turma_id uuid PRIMARY KEY, regime jsonb);
CREATE TABLE public.fixture_sync(origem uuid, destino uuid);
CREATE FUNCTION public.raa_nota_percurso_atual(uuid,uuid,uuid) RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT nota FROM public.fixture_percurso WHERE matricula_id=$2 AND disciplina_id=$3 $$;
CREATE FUNCTION public.resolve_regime_academico(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT regime FROM public.fixture_regime WHERE turma_id=$1 $$;
CREATE FUNCTION public.sync_dependencias_academicas_transicao(uuid,uuid,uuid) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN INSERT INTO public.fixture_sync VALUES($2,$3); RETURN '{"ok":true}'::jsonb; END $$;
\ir ../../migration_candidates/raa_exam_target_isolation_v1.sql
CREATE TRIGGER trg_result AFTER INSERT OR DELETE OR UPDATE OF nota,estado,exame_sessao_id,turma_disciplina_id ON public.exame_resultados FOR EACH ROW EXECUTE FUNCTION public.trigger_sync_dependencias_exame_resultado();
CREATE TRIGGER trg_session AFTER UPDATE OF estado ON public.exame_sessoes FOR EACH ROW EXECUTE FUNCTION public.trigger_sync_dependencias_exame_sessao();
-- Deterministic synthetic identities.
INSERT INTO public.anos_letivos VALUES ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000010',2026),('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000010',2027);
INSERT INTO public.matriculas VALUES ('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000001',2026,'ativo',NULL),('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000002',2027,'pendente','00000000-0000-4000-8000-000000000020');
INSERT INTO public.curso_matriz VALUES ('00000000-0000-4000-8000-000000000050','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000060',NULL);
INSERT INTO public.turma_disciplinas VALUES ('00000000-0000-4000-8000-000000000070','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000050',NULL);
INSERT INTO public.fixture_percurso VALUES ('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000060',8);
INSERT INTO public.fixture_regime VALUES ('00000000-0000-4000-8000-000000000040','{"escala":"quantitativa_secundario","eh_classe_exame":false}');
INSERT INTO public.dependencias_academicas_transicao VALUES ('00000000-0000-4000-8000-000000000101'),('00000000-0000-4000-8000-000000000102');
INSERT INTO public.exame_sessoes VALUES ('00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000001','aberta','extraordinario',now()),('00000000-0000-4000-8000-000000000081','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000001','aberta','exame_nacional',now());
INSERT INTO public.exame_componentes VALUES ('00000000-0000-4000-8000-000000000090','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000080',1,20),('00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000080',3,20),('00000000-0000-4000-8000-000000000092','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000081',1,20);
-- Test hard gate under privileged execution; only remove it inside rolled-back
-- fixture transaction to model a future authorized external writer.
DO $$ BEGIN
 BEGIN
 INSERT INTO public.exame_resultados VALUES ('00000000-0000-4000-8000-000000000110','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000090','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000030',NULL,'submetido',18,NULL,'00000000-0000-4000-8000-000000000101');
 RAISE EXCEPTION 'gate failed';
 EXCEPTION WHEN check_violation THEN
 IF SQLERRM NOT LIKE '%raa_external_exam_activation_gate_v1%' THEN RAISE; END IF;
 END;
END $$;
BEGIN;
ALTER TABLE public.exame_resultados DROP CONSTRAINT raa_external_exam_activation_gate_v1;
INSERT INTO public.exame_resultados VALUES
 ('00000000-0000-4000-8000-000000000110','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000090','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000030',NULL,'submetido',18,NULL,'00000000-0000-4000-8000-000000000101'),
 ('00000000-0000-4000-8000-000000000111','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000030',NULL,'submetido',14,NULL,'00000000-0000-4000-8000-000000000101'),
 ('00000000-0000-4000-8000-000000000112','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000090','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000030',NULL,'submetido',20,NULL,'00000000-0000-4000-8000-000000000102');
UPDATE public.exame_sessoes SET estado='publicada' WHERE id='00000000-0000-4000-8000-000000000080';
DO $$ DECLARE r jsonb; x record; e uuid:='00000000-0000-4000-8000-000000000010'; s uuid:='00000000-0000-4000-8000-000000000080'; m uuid:='00000000-0000-4000-8000-000000000020'; d uuid:='00000000-0000-4000-8000-000000000060'; td uuid:='00000000-0000-4000-8000-000000000070'; dep uuid:='00000000-0000-4000-8000-000000000101';
BEGIN
 r:=internal.klasse_raw_resolve_estado_resultado_academico_base(m,d);
 IF (r->>'nota')::numeric IS DISTINCT FROM 8 OR r->>'status' IS DISTINCT FROM 'reprovado' THEN RAISE EXCEPTION 'external altered current result %',r; END IF;
 SELECT * INTO x FROM internal.raa_exam_component_summary_v1(e,s,m,NULL,dep);
 IF x.total_componentes<>2 OR x.componentes_completos<>2 OR x.nota IS DISTINCT FROM 15 THEN RAISE EXCEPTION 'weighted external result %',x; END IF;
 SELECT * INTO x FROM internal.raa_exam_component_summary_v1(e,s,m,NULL,'00000000-0000-4000-8000-000000000102');
 IF x.componentes_completos<>1 THEN RAISE EXCEPTION 'different dependency mixed %',x; END IF;
 IF EXISTS(SELECT 1 FROM public.fixture_sync) THEN RAISE EXCEPTION 'external triggered internal sync'; END IF;
 BEGIN
 INSERT INTO public.exame_resultados VALUES ('00000000-0000-4000-8000-000000000113',e,s,'00000000-0000-4000-8000-000000000090',m,'00000000-0000-4000-8000-000000000030',td,'submetido',18,NULL,dep);
 RAISE EXCEPTION 'ambiguous target accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 INSERT INTO public.exame_resultados VALUES ('00000000-0000-4000-8000-000000000114',e,s,'00000000-0000-4000-8000-000000000090',m,'00000000-0000-4000-8000-000000000030',NULL,'submetido',18,NULL,dep);
 RAISE EXCEPTION 'duplicate target accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.exame_resultados) THEN RAISE EXCEPTION 'external result leaked'; END IF;
 BEGIN
 INSERT INTO public.exame_resultados VALUES ('00000000-0000-4000-8000-000000000115','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000030',NULL,'submetido',20,NULL,'00000000-0000-4000-8000-000000000102');
 RAISE EXCEPTION 'external authenticated write permitted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Regular exam shares enrollment/session/components but has a distinct target.
INSERT INTO public.exame_resultados VALUES
 ('00000000-0000-4000-8000-000000000120','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000090','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000070','submetido',9,NULL,NULL);
DO $$ DECLARE r jsonb; BEGIN
 r:=internal.klasse_raw_resolve_estado_resultado_academico_base('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000060');
 IF r->>'status' IS DISTINCT FROM 'pendente_formula' THEN RAISE EXCEPTION 'incomplete regular target treated as complete %',r; END IF;
END $$;
INSERT INTO public.exame_resultados VALUES
 ('00000000-0000-4000-8000-000000000121','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000070','submetido',13,NULL,NULL);
DO $$ DECLARE r jsonb; x record; n integer; BEGIN
 r:=internal.klasse_raw_resolve_estado_resultado_academico_base('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000060');
 IF (r->>'nota')::numeric IS DISTINCT FROM 12 OR r->>'status' IS DISTINCT FROM 'aprovado' THEN RAISE EXCEPTION 'regular weighted result %',r; END IF;
 SELECT count(*) INTO n FROM public.fixture_sync; IF n<>2 THEN RAISE EXCEPTION 'regular sync count %',n; END IF;
 UPDATE public.exame_resultados SET estado='anulado' WHERE id='00000000-0000-4000-8000-000000000111';
 IF (SELECT count(*) FROM public.fixture_sync)<>n THEN RAISE EXCEPTION 'external annulment triggered regular sync'; END IF;
 SELECT * INTO x FROM internal.raa_exam_component_summary_v1('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000020',NULL,'00000000-0000-4000-8000-000000000101');
 IF x.componentes_completos<>1 THEN RAISE EXCEPTION 'annulment not reflected %',x; END IF;
 r:=internal.klasse_raw_resolve_estado_resultado_academico_base('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000060');
 IF (r->>'nota')::numeric IS DISTINCT FROM 12 THEN RAISE EXCEPTION 'annulment affected regular result %',r; END IF;
 IF (SELECT nota FROM public.fixture_percurso) IS DISTINCT FROM 8 THEN RAISE EXCEPTION 'course grade changed'; END IF;
END $$;
ROLLBACK;
-- Test national weighted formula independently while gate remains active.
UPDATE public.fixture_regime SET regime='{"escala":"quantitativa_secundario","eh_classe_exame":true,"formula_mfd":{"peso_percurso":0.6,"peso_exame":0.4}}';
INSERT INTO public.exame_resultados VALUES ('00000000-0000-4000-8000-000000000130','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000081','00000000-0000-4000-8000-000000000092','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000070','submetido',16,NULL,NULL);
UPDATE public.exame_sessoes SET estado='publicada' WHERE id='00000000-0000-4000-8000-000000000081';
DO $$ DECLARE r jsonb; BEGIN
 r:=internal.klasse_raw_resolve_estado_resultado_academico_base('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000060');
 IF (r->>'nota')::numeric IS DISTINCT FROM 11.2 THEN RAISE EXCEPTION 'national formula regression %',r; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='raa_external_exam_activation_gate_v1') THEN RAISE EXCEPTION 'fixture removed gate permanently'; END IF;
END $$;
-- A technical regime without approved formula cannot inherit the general
-- national or extraordinary result even if a numerical result is present.
UPDATE public.fixture_regime SET regime=regime||'{"politica_academica":"pendente_homologacao_tecnica"}'::jsonb;
DO $$ DECLARE r jsonb; BEGIN
 r:=internal.klasse_raw_resolve_estado_resultado_academico_base('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000060');
 IF r->>'status' IS DISTINCT FROM 'pendente_formula' OR r->>'nota' IS NOT NULL
 THEN RAISE EXCEPTION 'unhomologated technical grade inherited general formula %',r; END IF;
 IF (SELECT nota FROM public.fixture_percurso) IS DISTINCT FROM 8 THEN RAISE EXCEPTION 'original mark changed'; END IF;
END $$;
SELECT 'RAA_TARGET_ISOLATION_FIXTURE_PASSED' AS marker;
