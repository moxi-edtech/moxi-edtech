-- Execute ONLY against the synthetic homologation school, after candidate,
-- in the same transaction, then ROLLBACK. Never run against production.
BEGIN;
DO $proof$
DECLARE
 s constant uuid:='5c86b0dc-95d6-4fa7-a621-965c5728bb81';
 y constant uuid:='c73a8ee0-259d-485d-810a-000000000003';
 p constant uuid:='b601465d-ed9b-4653-9d23-7627c0d89dd3';
 td constant uuid:='0d5f64d4-ce89-4566-832a-3e3f420ddb75';
 mid constant uuid:='3df7b13a-bc2b-5564-92b8-ee70a58a8a48';
 other_td constant uuid:='c1b70071-d560-4ff0-8e3b-742646ca524d';
 receipt_count bigint; official_count bigint; event_count bigint; actor uuid; late_student uuid; sess uuid:=gen_random_uuid(); a uuid; j jsonb; other_before jsonb; other_after jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM escolas WHERE id=s AND nome='[QA] Aula conjunta Estevão')
 OR NOT EXISTS(SELECT FROM turma_disciplinas td0 JOIN turmas t ON t.id=td0.turma_id AND t.escola_id=s WHERE td0.id=td AND td0.escola_id=s AND t.nome='[QA #844] Humanas')
 THEN RAISE EXCEPTION 'QA_FIXTURE_CHANGED'; END IF;
 -- Open only the synthetic QA period for the test; the normal grade guard stays enabled.
 UPDATE periodos_letivos SET trava_notas_em=now()+interval '1 day' WHERE escola_id=s AND id=p;
 SELECT count(*) INTO receipt_count FROM pauta_conclusoes WHERE escola_id=s;
 SELECT count(*) INTO official_count FROM pautas_oficiais WHERE escola_id=s;
 SELECT count(*) INTO event_count FROM eventos WHERE escola_id=s AND entidade_tipo='pauta_concluida';
 j:=klasse_private.school_grade_progress_impl_v2(s,y,p,td::text,'todos',0,NULL,true,50);
 IF j->>'total'<>'1' OR j->'items'->0->>'estado'<>'notas_pendentes' OR j->'items'->0->>'missing'<>'1'
 THEN RAISE EXCEPTION 'QA_INITIAL_STATE %',j; END IF;
 other_before:=klasse_private.school_grade_progress_impl_v2(s,y,p,other_td::text,'todos',0,NULL,true,50);
 INSERT INTO avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,nome,peso,nota_max,ano_letivo,trimestre,tipo)
 VALUES(s,td,p,'NPT',1,20,2026,1,'NPT') RETURNING id INTO a;
 INSERT INTO notas(escola_id,avaliacao_id,matricula_id,valor) VALUES(s,a,mid,0);
 j:=klasse_private.school_grade_progress_impl_v2(s,y,p,td::text,'todos',0,NULL,true,50);
 IF j->>'total'<>'1' OR j->'items'->0->>'estado'<>'concluida' OR j->'items'->0->>'missing'<>'0'
 OR j->'items'->0->>'concluido_em' IS NOT NULL OR j->'summary'->>'concluida'<>'1'
 THEN RAISE EXCEPTION 'QA_AUTO_COMPLETE %',j; END IF;
 IF (klasse_private.school_grade_progress_impl_v2(s,y,p,td::text,'concluida',0,NULL,true,50)->>'total')<>'1'
 OR (klasse_private.school_grade_progress_impl_v2(s,y,p,td::text,'por_concluir',0,NULL,true,50)->>'total')<>'0'
 THEN RAISE EXCEPTION 'QA_FILTER_PARITY'; END IF;
 -- Synthetic actor/session only, never an HTTP authentication claim.
 SELECT pr.profile_id INTO STRICT actor FROM turma_disciplinas td0 JOIN professores pr ON pr.id=td0.professor_id AND pr.escola_id=s WHERE td0.id=td AND td0.escola_id=s;
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(sess,actor,now(),now());
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',sess,'app_metadata',jsonb_build_object('escola_id',s))::text,true);
 IF public.teacher_completion_v2(s,td,p) IS DISTINCT FROM true THEN RAISE EXCEPTION 'QA_TEACHER_COMPLETE'; END IF;
 BEGIN
  PERFORM public.teacher_completion_v2(gen_random_uuid(),td,p);
  RAISE EXCEPTION 'QA_CROSS_SCHOOL_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 other_after:=klasse_private.school_grade_progress_impl_v2(s,y,p,other_td::text,'todos',0,NULL,true,50);
 IF other_before IS DISTINCT FROM other_after THEN RAISE EXCEPTION 'QA_JOINT_ORIGIN_CHANGED'; END IF;
 UPDATE notas SET valor=NULL WHERE escola_id=s AND avaliacao_id=a AND matricula_id=mid;
 j:=klasse_private.school_grade_progress_impl_v2(s,y,p,td::text,'todos',0,NULL,true,50);
 IF j->'items'->0->>'estado'<>'notas_pendentes' OR j->'items'->0->>'missing'<>'1'
 THEN RAISE EXCEPTION 'QA_REOPEN %',j; END IF;
 IF public.teacher_completion_v2(s,td,p) IS DISTINCT FROM false THEN RAISE EXCEPTION 'QA_TEACHER_REOPEN'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',gen_random_uuid(),'app_metadata',jsonb_build_object('escola_id',s))::text,true);
 BEGIN
  PERFORM public.teacher_completion_v2(s,td,p);
  RAISE EXCEPTION 'QA_REVOKED_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims','{}',true);
 UPDATE notas SET valor=0 WHERE escola_id=s AND avaliacao_id=a AND matricula_id=mid;
 INSERT INTO alunos(escola_id,nome) VALUES(s,'QA Auto Completion Late Enrollment') RETURNING id INTO late_student;
 INSERT INTO matriculas(escola_id,turma_id,session_id,ano_letivo,aluno_id,ativo,status,numero_chamada)
 SELECT s,t.id,y,t.ano_letivo,late_student,true,'ativo',99 FROM turma_disciplinas td0 JOIN turmas t ON t.id=td0.turma_id AND t.escola_id=s WHERE td0.id=td AND td0.escola_id=s;
 j:=klasse_private.school_grade_progress_impl_v2(s,y,p,td::text,'todos',0,NULL,true,50);
 IF j->'items'->0->>'estado'<>'notas_pendentes' OR j->'items'->0->>'missing'<>'2'
 THEN RAISE EXCEPTION 'QA_LATE_ENROLLMENT %',j; END IF;
 IF (SELECT count(*) FROM pauta_conclusoes WHERE escola_id=s)<>receipt_count
 OR (SELECT count(*) FROM pautas_oficiais WHERE escola_id=s)<>official_count
 OR (SELECT count(*) FROM eventos WHERE escola_id=s AND entidade_tipo='pauta_concluida')<>event_count
 THEN RAISE EXCEPTION 'QA_FORMAL_RECORD_CHANGED'; END IF;
 BEGIN
  PERFORM public.teacher_completion_v2(s,td,p);
  RAISE EXCEPTION 'QA_ANONYMOUS_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS: exact scope, zero, auto completeness, filters, joint origin, revalidation, no receipt/publication, anonymous denied';
END $proof$;
ROLLBACK;
