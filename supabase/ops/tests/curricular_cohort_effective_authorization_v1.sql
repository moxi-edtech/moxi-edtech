-- Run ONLY on klasse-homologacao without real data. All synthetic rows roll back.
-- No HTTP or real Auth session: role and claims are transaction-local.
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
 INSERT INTO public.turmas(escola_id,curso_id,classe_id,ano_letivo,ano_letivo_id,session_id,nome,turma_codigo,letra,turno,opcoes_curriculares_turma)
 VALUES(s,c,cl,2026,y,y,'10 D fixture','P0-D','D','M',jsonb_build_object('lingua',en)) RETURNING id INTO direct_id;
 IF (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=direct_id)<>n-1 THEN RAISE EXCEPTION 'DIRECT_CREATION_HYDRATION_FAILED'; END IF;
 UPDATE public.turmas SET sala='Sala teste',capacidade_maxima=35 WHERE escola_id=s AND id=direct_id;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 OR NOT EXISTS(SELECT 1 FROM public.turmas WHERE id=direct_id AND sala='Sala teste' AND capacidade_maxima=35) THEN RAISE EXCEPTION 'LEGITIMATE_EDIT_FAILED'; END IF;
 BEGIN UPDATE public.turmas SET opcoes_curriculares_turma=jsonb_build_object('lingua',fr) WHERE id=ta AND escola_id=s;
 RAISE EXCEPTION 'DIRECT_WRITE_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'CURRICULAR_COHORT_USE_CANONICAL_WRITER' THEN RAISE; END IF; END;
 BEGIN PERFORM public.curriculo_set_turma_cohort_choice(s,ta,cc,jsonb_build_object('lingua',fr)); RAISE EXCEPTION 'DIVERGENCE_ACCEPTED'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED' THEN RAISE; END IF; END;
 BEGIN UPDATE public.turmas SET status_fecho='FECHADO' WHERE id=ta; RAISE EXCEPTION 'CLOSE_BYPASS'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 r:=public.duplicar_turmas_selectivas_v1(s,y,jsonb_build_array(jsonb_build_object('origem_id',ta,'nome','10 C fixture','codigo','P0-C','letra','C')));
 target:=(r->'turmas'->0->>'id')::uuid;
 IF target IS NULL OR (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=target)<>n-1 OR EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id WHERE td.turma_id=target AND (cm.disciplina_id=fr OR td.professor_id IS NOT NULL)) THEN RAISE EXCEPTION 'DUPLICATION_MISMATCH %',r; END IF;
 -- The actual role helper must deny an ordinary student, not just hide an absent row.
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',student,'role','authenticated','escola_id',s)::text,true);
 PERFORM set_config('request.jwt.claim.sub',student::text,true);
 UPDATE public.turmas SET sala='Invalid' WHERE id=direct_id; GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>0 THEN RAISE EXCEPTION 'STUDENT_UPDATE_ACCEPTED'; END IF;
 BEGIN PERFORM public.duplicar_turmas_selectivas_v1(s,y,jsonb_build_array(jsonb_build_object('origem_id',ta,'nome','Denied','codigo','P0-X','letra','X'))); RAISE EXCEPTION 'STUDENT_DUPLICATION_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','escola_id',s)::text,true);
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 BEGIN PERFORM public.duplicar_turmas_selectivas_v1(other_school,y,jsonb_build_array(jsonb_build_object('origem_id',ta,'nome','Denied','codigo','P0-X','letra','X'))); RAISE EXCEPTION 'CROSS_TENANT_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('test.result',jsonb_build_object('published_matrix',n,'offerings_per_turma',n-1,'generated',2,'direct_creation',1,'legitimate_edit',1,'duplicated',1,'direct_write_denied',true,'divergence_denied',true,'close_denied',true,'student_denied',true,'cross_tenant_denied',true,'retry_ok',true)::text,true);
END $test$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT 'EFFECTIVE_CURRICULAR_AUTHORIZATION_PASSED' as result,current_setting('test.result')::jsonb as evidence;
ROLLBACK;
