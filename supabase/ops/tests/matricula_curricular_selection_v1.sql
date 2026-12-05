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
\ir ../../migration_candidates/matricula_curricular_selection_v1.sql
\ir ../../migration_candidates/matricula_curricular_academic_boundary_v1.sql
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
