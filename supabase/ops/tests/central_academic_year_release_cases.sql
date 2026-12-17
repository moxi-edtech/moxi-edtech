-- Actual candidate/installed RPC bodies, synthetic isolated PG17 data.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database()<>'central_year_fixture' OR current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999 THEN RAISE EXCEPTION 'LOCAL_PG17_FIXTURE_REQUIRED'; END IF;
END $$;
INSERT INTO public.escolas(id,nome) VALUES (aid(1),'Standard'),(aid(2),'Retroactive'),(aid(3),'First setup'),(aid(4),'Central provision'),(aid(5),'No release');
INSERT INTO auth.users(id) VALUES (aid(101)),(aid(102)),(aid(103)),(aid(104));
INSERT INTO public.profiles(user_id,role) VALUES (aid(101),'admin'),(aid(102),'super_admin'),(aid(103),'admin'),(aid(104),'professor');
INSERT INTO auth.sessions VALUES (aid(201),aid(101),now()+interval '1 hour'),(aid(202),aid(102),now()+interval '1 hour'),(aid(203),aid(103),now()-interval '1 hour'),(aid(204),aid(104),now()+interval '1 hour');
INSERT INTO public.escola_users VALUES (aid(1),aid(101),'admin'),(aid(2),aid(101),'admin'),(aid(3),aid(101),'admin'),(aid(5),aid(101),'admin'),(aid(1),aid(103),'admin'),(aid(1),aid(104),'professor');
INSERT INTO public.calendarios_oficiais_anos VALUES (2026,'2026-09-01','2027-08-31','fixture-v1','PUBLICADO');
INSERT INTO public.calendario_templates VALUES (aid(301),2026,2026,'2026-09-01','2027-08-31','fixture-v1','PUBLICADO',true,'REGULAR_ADULTOS');
INSERT INTO public.calendario_template_items(id,template_id,tipo,numero,nome,data_inicio,data_fim,peso) VALUES
(aid(311),aid(301),'PERIODO_LETIVO',1,'T1','2026-09-01','2026-12-18',30),
(aid(312),aid(301),'PERIODO_LETIVO',2,'T2','2027-01-04','2027-04-09',30),
(aid(313),aid(301),'PERIODO_LETIVO',3,'T3','2027-04-26','2027-06-18',40);
INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo) VALUES
(aid(11),aid(1),2025,'2025-09-01','2026-07-31',true),
(aid(21),aid(2),2025,'2025-09-01','2026-07-31',true),
(aid(51),aid(5),2025,'2025-09-01','2026-07-31',true);
-- Fixture only: central preparation uses the same MED payload shape.
CREATE FUNCTION public.fixture_med_terms() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_agg(jsonb_build_object('tipo','TRIMESTRE','numero',numero,'data_inicio',data_inicio,'data_fim',data_fim,'peso',peso,'source_template_id',template_id,'source_item_id',id) ORDER BY numero) FROM public.calendario_template_items
$$;
GRANT EXECUTE ON FUNCTION public.fixture_med_terms() TO authenticated;
CREATE FUNCTION public.fixture_set_actor(p_user int,p_session int,p_school int)
RETURNS void LANGUAGE plpgsql AS $$
 BEGIN PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',aid(p_user),'session_id',aid(p_session),'role','authenticated','app_metadata',jsonb_build_object('escola_id',aid(p_school)))::text,false); END
$$;
-- Use transaction boundaries for actual stored role tests. No test users on
-- hosted systems. The candidate's preflight has already verified old ACLs.
SET ROLE authenticated;
SELECT public.fixture_set_actor(101,201,1);
DO $$ BEGIN
 IF public.academic_year_transition_is_released(aid(1),2026,aid(11)) THEN RAISE EXCEPTION 'UNRELEASED'; END IF;
 BEGIN PERFORM public.release_academic_year_transition(aid(1),2026,'local approval forbidden'); RAISE EXCEPTION 'SELF_APPROVAL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.anos_letivos(escola_id,ano,data_inicio,data_fim) VALUES(aid(1),2026,'2026-09-01','2027-08-31'); RAISE EXCEPTION 'DIRECT_WRITE'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.aplicar_calendario_med_canonico_v1(aid(1),2026,public.fixture_med_terms(),'[]','[]'); RAISE EXCEPTION 'UNRELEASED_PREPARATION'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'ACADEMIC_YEAR_RELEASE_REQUIRED' THEN RAISE; END IF; END;
END $$;
SELECT public.fixture_set_actor(102,202,1);
DO $$ DECLARE a jsonb; BEGIN
 BEGIN PERFORM public.release_academic_year_transition(aid(1),2027,'skip year forbidden'); RAISE EXCEPTION 'YEAR_SKIP'; EXCEPTION WHEN check_violation THEN NULL; END;
 a:=public.release_academic_year_transition(aid(1),2026,'Approve standard test');
 IF a->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'RELEASE_FAILED'; END IF;
 a:=public.release_academic_year_transition(aid(1),2026,'Approve standard test');
 IF a->>'already_released' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'NON_IDEMPOTENT_RELEASE'; END IF;
 PERFORM public.release_academic_year_transition(aid(2),2026,'Approve retroactive test');
 PERFORM public.release_academic_year_transition(aid(3),2026,'Approve initial setup test');
END $$;
SELECT public.fixture_set_actor(101,201,1);
DO $$ DECLARE target uuid; BEGIN
 IF NOT public.academic_year_transition_is_released(aid(1),2026,aid(11)) OR public.academic_year_transition_is_released(aid(2),2026,aid(21)) OR public.academic_year_transition_is_released(aid(1),2026,NULL) THEN RAISE EXCEPTION 'RELEASE_SCOPE'; END IF;
 target:=(public.aplicar_calendario_med_canonico_v1(aid(1),2026,public.fixture_med_terms(),'[]','[]')->>'target_id')::uuid;
 IF target IS NULL THEN RAISE EXCEPTION 'PREPARATION_FAILED'; END IF;
 IF (public.cutover_ano_letivo_v3(aid(1),aid(11),target)->>'ok') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'STANDARD_FAILED'; END IF;
 BEGIN PERFORM public.cutover_ano_letivo_v3(aid(1),aid(11),target); RAISE EXCEPTION 'STALE_REPLAY'; EXCEPTION WHEN check_violation THEN NULL; END;
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE id=target AND ativo) THEN RAISE EXCEPTION 'STANDARD_POINTER_FAILED'; END IF;
END $$;
SELECT public.fixture_set_actor(101,201,2);
SELECT public.aplicar_calendario_med_canonico_v1(aid(2),2026,public.fixture_med_terms(),'[]','[]');
RESET ROLE;
SELECT set_config('request.jwt.claims','{}',false);
-- Retroactive transition uses the real routine with paid and debtor pupils;
-- fixture does not fabricate financial history in any external database.
INSERT INTO public.classes VALUES (aid(401),aid(2),aid(410),5),(aid(402),aid(2),aid(410),6);
INSERT INTO public.turmas VALUES (aid(421),aid(2),aid(21),aid(410),aid(401),5,'5A','Manhã','A'),(aid(422),aid(2),(SELECT id FROM public.anos_letivos WHERE escola_id=aid(2) AND ano=2026),aid(410),aid(402),6,'6A','Manhã','A');
INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo,status,ativo,numero_matricula) VALUES (aid(431),aid(2),aid(441),aid(421),aid(21),2025,'ativo',true,'A1'),(aid(432),aid(2),aid(442),aid(421),aid(21),2025,'ativo',true,'A2');
INSERT INTO public.financeiro_ledger VALUES (aid(2),aid(441),'debito',3000),(aid(2),aid(441),'credito',3000),(aid(2),aid(442),'debito',3000);
SET ROLE authenticated;
SELECT public.fixture_set_actor(101,201,2);
DO $$ DECLARE target uuid; r jsonb; BEGIN
 SELECT id INTO STRICT target FROM public.anos_letivos WHERE escola_id=aid(2) AND ano=2026;
 r:=public.cutover_ano_letivo_retroativo(aid(2),aid(21),target);
 IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'promoted' IS DISTINCT FROM '1' OR r->>'debtors_held' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'RETROACTIVE_FAILED %',r; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{}',false);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.matriculas WHERE escola_id=aid(2) AND ano_letivo=2026 AND aluno_id=aid(441) AND ativo)<>1 OR EXISTS(SELECT 1 FROM public.matriculas WHERE escola_id=aid(2) AND ano_letivo=2026 AND aluno_id=aid(442)) THEN RAISE EXCEPTION 'DEBTOR_REGRESSION'; END IF;
 IF (SELECT count(*) FROM public.financeiro_ledger)<>3 OR (SELECT sum(valor) FROM public.financeiro_ledger)<>9000 THEN RAISE EXCEPTION 'FINANCIAL_HISTORY_CHANGED'; END IF;
END $$;
SET ROLE authenticated;
SELECT public.fixture_set_actor(101,201,3);
DO $$ DECLARE target uuid; BEGIN
 target:=(public.aplicar_calendario_med_canonico_v1(aid(3),2026,public.fixture_med_terms(),'[]','[]')->>'target_id')::uuid;
 IF (public.setup_active_ano_letivo(aid(3),jsonb_build_object('id',target,'ano',2026,'data_inicio','2026-09-01','data_fim','2027-08-31','ativo',true))->>'ativo') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FIRST_ACTIVATION_FAILED'; END IF;
END $$;
SELECT public.fixture_set_actor(103,203,1);
DO $$ BEGIN
 BEGIN PERFORM public.release_academic_year_transition(aid(1),2026,'expired actor forbidden'); RAISE EXCEPTION 'EXPIRED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT public.fixture_set_actor(104,204,1);
DO $$ BEGIN
 IF public.academic_year_transition_is_released(aid(1),2026,aid(11)) THEN RAISE EXCEPTION 'TEACHER_RELEASE_SCOPE'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{}',false);
-- Exercise the real bootstrap/readiness triggers through a central actor;
-- full CRM provisioning and GoTrue HTTP are independent existing tests.
SELECT public.fixture_set_actor(102,202,4);
INSERT INTO public.anos_letivos(escola_id,ano,data_inicio,data_fim,ativo) VALUES (aid(4),2026,'2026-09-01','2027-08-31',true);
SELECT set_config('request.jwt.claims','{}',false);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.periodos_letivos WHERE escola_id=aid(4) AND source_template_id IS NOT NULL)<>3 THEN RAISE EXCEPTION 'CENTRAL_BOOTSTRAP_FAILED'; END IF;
 IF has_table_privilege('authenticated','internal.academic_year_releases','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_function_privilege('anon','public.release_academic_year_transition(uuid,integer,text)','EXECUTE') THEN RAISE EXCEPTION 'CENTRAL_RELEASE_ACL'; END IF;
END $$;
SELECT 'PASS: exact PG17 candidate; release isolation; preparation; V3; retroactive paid/debtor; initial activation; central bootstrap; ACL' AS result;

-- Prepare a separate cohort for the independent-session concurrency test.
SET ROLE authenticated;
SELECT public.fixture_set_actor(102,202,5);
SELECT public.release_academic_year_transition(aid(5),2026,'Approve concurrent transition');
SELECT public.fixture_set_actor(101,201,5);
SELECT public.aplicar_calendario_med_canonico_v1(aid(5),2026,public.fixture_med_terms(),'[]','[]');
RESET ROLE;
SELECT set_config('request.jwt.claims','{}',false);
