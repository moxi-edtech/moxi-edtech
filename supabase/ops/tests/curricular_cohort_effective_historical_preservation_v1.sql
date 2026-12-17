-- Run only on empty isolated homologation with historical preservation functions installed.
-- Uses effective official periods; no real HTTP login, all data rolled back.
BEGIN;
SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='45s';
DO $seed$
DECLARE s uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); y uuid:=gen_random_uuid(); other_school uuid:=gen_random_uuid(); student uuid:=gen_random_uuid();
BEGIN
 IF EXISTS(SELECT 1 FROM public.turmas) OR EXISTS(SELECT 1 FROM auth.users) THEN RAISE EXCEPTION 'FIXTURE_REQUIRES_EMPTY_HOMOLOGATION'; END IF;
 INSERT INTO public.escolas(id,nome,slug,login_sigla) VALUES(s,'P0 Fixture Curricular','p0-fixture-curricular','P0FC'),(other_school,'P0 Fixture Outra Escola','p0-fixture-outra','P0FO');
 INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
 VALUES(u,'authenticated','authenticated','p0-fixture-curricular@example.invalid','{}',jsonb_build_object('nome','Fixture curricular','escola_id',s)),
 (student,'authenticated','authenticated','p0-fixture-aluno@example.invalid','{}',jsonb_build_object('nome','Fixture aluno','escola_id',s));
 INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES(s,u,'admin_escola'),(s,student,'aluno');
 INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo) VALUES(y,s,2026,'2026-09-01','2027-08-31',true);
 PERFORM set_config('test.school',s::text,true);
 PERFORM set_config('test.other',other_school::text,true);
 PERFORM set_config('test.year',y::text,true);
 PERFORM set_config('test.actor',u::text,true);
 PERFORM set_config('test.student',student::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','escola_id',s)::text,true);
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
END $seed$;
SET LOCAL ROLE authenticated;
DO $test$
DECLARE s uuid:=current_setting('test.school')::uuid; y uuid:=current_setting('test.year')::uuid; r jsonb; p record; c uuid; cl uuid; cc uuid; en uuid; fr uuid:=gen_random_uuid(); ta uuid; tb uuid; target uuid; direct_id uuid; choices jsonb; n integer; changed integer; actor uuid:=current_setting('test.actor')::uuid; student uuid:=current_setting('test.student')::uuid; other_school uuid:=current_setting('test.other')::uuid; original jsonb;
BEGIN
 r:=public.curriculo_install_orchestrated(s,'esg_puniv_cfb',y,false,false,NULL,NULL,NULL);
 IF (r->>'ok') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'INSTALL_FAILED %',r; END IF;
 c:=(r->'applied'->>'curso_id')::uuid;
 SELECT id INTO STRICT cl FROM public.classes WHERE escola_id=s AND curso_id=c AND numero=10;
 SELECT id INTO STRICT cc FROM public.curso_curriculos WHERE escola_id=s AND curso_id=c AND classe_id=cl AND status='draft';
 SELECT cm.disciplina_id INTO STRICT en FROM public.curso_matriz cm JOIN public.disciplinas_catalogo d ON d.id=cm.disciplina_id WHERE cm.curso_curriculo_id=cc AND d.nome='Língua Estrangeira';
 INSERT INTO public.disciplinas_catalogo(id,escola_id,nome) VALUES(fr,s,'Francês - teste');
 INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,ativo,obrigatoria,classificacao,carga_horaria_semanal,periodos_ativos,entra_no_horario,conta_para_media_med,avaliacao_mode)
 SELECT s,c,cl,fr,cc,true,false,'optativa',cm.carga_horaria_semanal,cm.periodos_ativos,cm.entra_no_horario,cm.conta_para_media_med,cm.avaliacao_mode
 FROM public.curso_matriz cm WHERE cm.curso_curriculo_id=cc AND cm.disciplina_id=en;
 r:=public.curriculo_assign_cohort_group(s,c,cl,y,cc,'lingua',ARRAY[en,fr]);
 IF (r->>'updated')::int IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'GROUP_FAILED %',r; END IF;
 SELECT * INTO STRICT p FROM public.curriculo_publish(s,c,y,1,false,cl);
 IF NOT coalesce(p.ok,false) THEN RAISE EXCEPTION 'PUBLISH_FAILED %',row_to_json(p); END IF;
 SELECT count(*) INTO n FROM public.curso_matriz WHERE curso_curriculo_id=cc AND ativo;
 IF n<>10 THEN RAISE EXCEPTION 'MATRIX_UNEXPECTED %',n; END IF;
 choices:=jsonb_build_object('turmas',jsonb_build_array(jsonb_build_object('classeId',cl,'turno','M','opcoes_curriculares_turma',jsonb_build_object('lingua',en)),jsonb_build_object('classeId',cl,'turno','M','opcoes_curriculares_turma',jsonb_build_object('lingua',fr))));
 r:=public.gerar_turmas_from_curriculo(s,c,2026,choices,'fixture-p0-effective');
 IF (r->>'turmas_criadas')::int IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'GENERATION_FAILED %',r; END IF;
 SELECT id INTO STRICT ta FROM public.turmas WHERE escola_id=s AND classe_id=cl AND opcoes_curriculares_turma=jsonb_build_object('lingua',en);
 SELECT id INTO STRICT tb FROM public.turmas WHERE escola_id=s AND classe_id=cl AND opcoes_curriculares_turma=jsonb_build_object('lingua',fr);
 IF (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id IN (ta,tb))<>2*(n-1) OR EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id WHERE (td.turma_id=ta AND cm.disciplina_id=fr) OR (td.turma_id=tb AND cm.disciplina_id=en)) THEN RAISE EXCEPTION 'GENERATION_COHORT_MISMATCH'; END IF;
 IF public.gerar_turmas_from_curriculo(s,c,2026,choices,'fixture-p0-effective') IS DISTINCT FROM r THEN RAISE EXCEPTION 'GENERATION_RETRY_FAILED'; END IF;

 PERFORM set_config('test.c',c::text,true);
 PERFORM set_config('test.cl',cl::text,true);
 PERFORM set_config('test.cc',cc::text,true);
 PERFORM set_config('test.archived',ta::text,true);
 PERFORM set_config('test.active',tb::text,true);
 PERFORM set_config('test.en',en::text,true);
END $test$;
RESET ROLE;
UPDATE public.turmas SET status_validacao='arquivado' WHERE id=current_setting('test.archived')::uuid AND escola_id=current_setting('test.school')::uuid;
SET LOCAL ROLE authenticated;
DO $historic$
DECLARE s uuid:=current_setting('test.school')::uuid; y uuid:=current_setting('test.year')::uuid; c uuid:=current_setting('test.c')::uuid; cl uuid:=current_setting('test.cl')::uuid; cc uuid:=current_setting('test.cc')::uuid; ta uuid:=current_setting('test.archived')::uuid; tb uuid:=current_setting('test.active')::uuid; en uuid:=current_setting('test.en')::uuid; before_a jsonb; before_b uuid[]; before_av jsonb; r jsonb; p record; v int; n int;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.periodos_letivos WHERE escola_id=s AND ano_letivo_id=y AND tipo='TRIMESTRE' AND source_template_id IS NOT NULL AND source_item_id IS NOT NULL) THEN RAISE EXCEPTION 'OFFICIAL_PERIOD_MISSING'; END IF;
 SELECT jsonb_agg(to_jsonb(td) ORDER BY td.id) INTO before_a FROM public.turma_disciplinas td WHERE td.escola_id=s AND td.turma_id=ta;
 SELECT array_agg(id ORDER BY id) INTO before_b FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=tb;
 SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb) INTO before_av FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE td.escola_id=s AND td.turma_id=ta;
 IF jsonb_array_length(before_a) IS DISTINCT FROM 9 OR cardinality(before_b) IS DISTINCT FROM 9 THEN RAISE EXCEPTION 'FIXTURE_MISSING_OFFERS'; END IF;
 IF jsonb_array_length(before_av) IS DISTINCT FROM 81 THEN RAISE EXCEPTION 'HISTORICAL_ASSESSMENT_FIXTURE_INCOMPLETE'; END IF;
 v:=public.curriculo_create_avaliacoes_for_turmas(s,c,y,cl);
 IF (SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb) FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE td.escola_id=s AND td.turma_id=ta) IS DISTINCT FROM before_av THEN RAISE EXCEPTION 'ARCHIVED_ASSESSMENT_CHANGED'; END IF;
 BEGIN PERFORM public.curriculo_set_turma_cohort_choice(s,ta,cc,jsonb_build_object('lingua',en)); RAISE EXCEPTION 'ARCHIVED_CHOICE_ACCEPTED'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'CURRICULAR_TURMA_NOT_OPERATIONAL' THEN RAISE; END IF; END;
 r:=public.curriculo_ensure_editable_class(s,c,cl,y);
 SELECT version INTO STRICT n FROM public.curso_curriculos WHERE id=(r->>'draftCurriculoId')::uuid;
 SELECT * INTO STRICT p FROM public.curriculo_publish(s,c,y,n,false,cl);
 IF NOT coalesce(p.ok,false) THEN RAISE EXCEPTION 'REPUBLICATION_FAILED %',row_to_json(p); END IF;
 IF (SELECT jsonb_agg(to_jsonb(td) ORDER BY td.id) FROM public.turma_disciplinas td WHERE td.escola_id=s AND td.turma_id=ta) IS DISTINCT FROM before_a THEN RAISE EXCEPTION 'ARCHIVED_OFFERINGS_CHANGED'; END IF;
 IF (SELECT array_agg(id ORDER BY id) FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=tb) IS DISTINCT FROM before_b THEN RAISE EXCEPTION 'ACTIVE_OFFERING_IDS_CHANGED'; END IF;
 IF (SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb) FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE td.escola_id=s AND td.turma_id=ta) IS DISTINCT FROM before_av THEN RAISE EXCEPTION 'ARCHIVED_ASSESSMENT_CHANGED_AFTER_PUBLISH'; END IF;
 r:=public.curriculo_sync_published_offerings(s,c,y,cl);
 IF (r->>'updated')::int<>0 OR (r->>'inserted')::int<>0 THEN RAISE EXCEPTION 'NOT_IDEMPOTENT %',r; END IF;
 PERFORM set_config('test.result',jsonb_build_object('archived_offers_preserved',9,'active_ids_preserved',9,'archived_assessments_preserved',jsonb_array_length(before_av),'active_assessments_created_on_retry',v,'archived_assessments_changed',0,'choice_denied',true,'retry_ok',true)::text,true);
END $historic$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT 'EFFECTIVE_HISTORICAL_PRESERVATION_PASSED' as result,current_setting('test.result')::jsonb as evidence;
ROLLBACK;
