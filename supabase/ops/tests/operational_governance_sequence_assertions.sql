\set ON_ERROR_STOP on
-- Run only after installing all six exact increments on a disposable fixture.
INSERT INTO public.escolas(id,config_portal_admissao) VALUES ('10000000-0000-0000-0000-000000000001','{"modo_portal_admissoes":"pre_candidatura_proximo_ano","other_setting":"preserved"}');
INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo) VALUES
('10000000-0000-0000-0000-000000000026','10000000-0000-0000-0000-000000000001',2026,current_date-60,current_date+60,true),
('10000000-0000-0000-0000-000000000027','10000000-0000-0000-0000-000000000001',2027,current_date+61,current_date+450,false);
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','diretor');
INSERT INTO public.profiles(user_id) VALUES ('20000000-0000-0000-0000-000000000001');
INSERT INTO auth.users(id) VALUES ('20000000-0000-0000-0000-000000000001');
INSERT INTO auth.sessions(id,user_id) VALUES ('20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001');
INSERT INTO public.cursos VALUES ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001');
INSERT INTO public.classes(id,escola_id,curso_id,ano_letivo_id,nome,numero) VALUES
('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',NULL,'10ª',10);
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claims','{"session_id":"20000000-0000-0000-0000-000000000002","sub":"20000000-0000-0000-0000-000000000001"}',false);
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001'; b jsonb; n jsonb; r jsonb;
 rows jsonb:='[{"classe_id":"40000000-0000-0000-0000-000000000001","nome":"10 A","turno":"Manhã","sala":"","vagas":30}]';
BEGIN
 IF public.get_school_operational_readiness(s,2027)->>'ok'<>'true' THEN RAISE EXCEPTION 'director denied'; END IF;
 SELECT config_portal_admissao INTO b FROM public.escolas WHERE id=s;
 n:=b||jsonb_build_object('public_admission_cutover',jsonb_build_object('year',2027,'starts_on',to_char(current_date+30,'YYYY-MM-DD')));
 r:=public.klasse_governance_write_v1(s,'config',n,b);
 IF r->'config' IS DISTINCT FROM n THEN RAISE EXCEPTION 'schedule mismatch'; END IF;
 BEGIN
  UPDATE public.escolas SET config_portal_admissao=b WHERE id=s;
  RAISE EXCEPTION 'direct write accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 r:=public.klasse_abrir_ingresso_proximo_ano_v1(s,2027,now(),now()+interval '10 days');
 IF r->>'candidaturas_agendadas'<>'true' THEN RAISE EXCEPTION 'schedule not preserved'; END IF;
 r:=public.school_next_year_class_plan(s,2027,0,rows);
 IF r->>'rev'<>'1' THEN RAISE EXCEPTION 'draft save failed'; END IF;
 BEGIN
  PERFORM public.klasse_clone_academic_structure_v3(s,'10000000-0000-0000-0000-000000000026','10000000-0000-0000-0000-000000000027',0,0);
  RAISE EXCEPTION 'stale plan accepted';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 BEGIN
  PERFORM public.klasse_clone_academic_structure_v3(s,'10000000-0000-0000-0000-000000000026','10000000-0000-0000-0000-000000000027',0,1);
  RAISE EXCEPTION 'unpublished curriculum accepted';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO public.curso_curriculos(id,escola_id,ano_letivo_id,status,curso_id,classe_id) VALUES
('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000027','published','30000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001');
INSERT INTO public.curso_matriz(id,escola_id,curso_curriculo_id,disciplina_id,avaliacao_disciplina_id,ativo,curso_id,classe_id) VALUES
('60000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000002','60000000-0000-0000-0000-000000000002',true,'30000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001'; r jsonb;
BEGIN
 r:=public.klasse_clone_academic_structure_v3(s,'10000000-0000-0000-0000-000000000026','10000000-0000-0000-0000-000000000027',0,1);
 IF r->>'ok'<>'true' OR r->>'class_plan_revision'<>'1' THEN RAISE EXCEPTION 'clone failed %',r; END IF;
 r:=public.klasse_clone_academic_structure_v3(s,'10000000-0000-0000-0000-000000000026','10000000-0000-0000-0000-000000000027',0,1);
 IF r->>'ok'<>'true' THEN RAISE EXCEPTION 'retry failed'; END IF;
 IF public.school_next_year_class_plan(s,2027)->>'applied_rev'<>'1' THEN RAISE EXCEPTION 'applied rev not stored'; END IF;
 BEGIN
  PERFORM public.school_next_year_class_plan(s,2027,1,'[]');
  RAISE EXCEPTION 'applied draft editable';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.turmas WHERE session_id='10000000-0000-0000-0000-000000000027')<>1 OR
 (SELECT count(*) FROM public.turma_disciplinas WHERE curso_matriz_id='60000000-0000-0000-0000-000000000001' AND professor_id IS NULL)<>1
 THEN RAISE EXCEPTION 'duplicate or wrong curriculum hydration'; END IF;
 IF (SELECT count(*) FROM public.audit_logs WHERE action='NEXT_YEAR_CLASS_PLAN_APPLIED')<>1 THEN RAISE EXCEPTION 'missing or duplicate plan audit'; END IF;
END $$;
SELECT 'SEQUENCE_BEHAVIOR_PASS';
