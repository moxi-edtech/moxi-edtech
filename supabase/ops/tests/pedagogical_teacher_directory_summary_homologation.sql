-- HOMOLOGATION ONLY. Install the teacher profile and directory candidates in
-- the same transaction without committing first; this fixture rolls back.
BEGIN;
DO $fixture$ BEGIN
 IF to_regprocedure('public.klasse_pedagogical_teacher_directory_v1(uuid,text,integer,integer)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.escolas WHERE id='4089c237-b2f8-4317-b2d5-8a9db07284af' AND slug='klasse-homologacao-alfa')
 THEN RAISE EXCEPTION 'HOMOLOGATION_FIXTURE_REQUIRED'; END IF;
END $fixture$;
UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE escola_id='4089c237-b2f8-4317-b2d5-8a9db07284af' AND user_id='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc';
INSERT INTO public.teachers(escola_id,profile_id,nome_completo,genero,habilitacoes,vinculo_contratual,carga_horaria_maxima,turnos_disponiveis,is_diretor_turma) VALUES('4089c237-b2f8-4317-b2d5-8a9db07284af','d95db246-d4d5-4452-bb68-d92d66b3d7de','Docente QA inicial','M','Licenciatura','Efetivo',20,ARRAY['Manhã'],false);
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','9de986e9-b0e1-4ac6-b9f0-a10d84086dfc',clock_timestamp(),clock_timestamp());
DO $acl$ BEGIN
 IF has_function_privilege('anon','public.klasse_pedagogical_teacher_profile_v1(uuid,uuid,text,uuid[])','EXECUTE') OR has_function_privilege('authenticated','public.klasse_pedagogical_teacher_profile_actor_v1(uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'ACL_TEST_FAILED'; END IF;
END $acl$;
UPDATE public.escola_users SET papel='admin_escola' WHERE escola_id='4089c237-b2f8-4317-b2d5-8a9db07284af' AND user_id='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc';
SELECT set_config('request.jwt.claims','{"sub":"9de986e9-b0e1-4ac6-b9f0-a10d84086dfc","role":"authenticated","session_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","escola_id":"4089c237-b2f8-4317-b2d5-8a9db07284af"}',true);
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_teacher_workload_enabled=true WHERE school_id='4089c237-b2f8-4317-b2d5-8a9db07284af';
DO $seed$
DECLARE e uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; u uuid:='d95db246-d4d5-4452-bb68-d92d66b3d7de';
 y uuid; a integer; c uuid; cl uuid; cv uuid; sd uuid; m uuid; t uuid; pr uuid;
BEGIN
 SELECT id,ano INTO STRICT y,a FROM public.anos_letivos WHERE escola_id=e AND ativo AND arquivado_em IS NULL;
 INSERT INTO public.cursos(escola_id,codigo,nome,tipo) VALUES(e,'QA-TCH','Curso docente QA','geral') RETURNING id INTO c;
 INSERT INTO public.classes(escola_id,nome,curso_id,ano_letivo_id,numero,nivel) VALUES(e,'8.ª QA',c,y,8,'secundario') RETURNING id INTO cl;
 INSERT INTO public.curso_curriculos(escola_id,curso_id,ano_letivo_id,version,status,classe_id) VALUES(e,c,y,1,'published',cl) RETURNING id INTO cv;
 INSERT INTO public.disciplinas_catalogo(escola_id,nome) VALUES(e,'Disciplina QA docente') RETURNING id INTO sd;
 INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,ativo,carga_horaria_semanal) VALUES(e,c,cl,sd,cv,true,4) RETURNING id INTO m;
 INSERT INTO public.turmas(escola_id,nome,ano_letivo_id,session_id,ano_letivo,curso_id,classe_id,nivel_ensino,classe_num,status_fecho)
 VALUES(e,'Turma QA docente',y,y,a,c,cl,'secundario',8,'ABERTO') RETURNING id INTO t;
 SELECT id INTO pr FROM public.professores WHERE escola_id=e AND profile_id=u ORDER BY id LIMIT 1;
 IF pr IS NULL THEN INSERT INTO public.professores(escola_id,profile_id) VALUES(e,u) RETURNING id INTO pr; END IF;
 UPDATE public.turma_disciplinas SET professor_id=pr,carga_horaria_semanal=4 WHERE escola_id=e AND turma_id=t AND curso_matriz_id=m;
 IF NOT FOUND THEN INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal) VALUES(e,t,m,pr,4); END IF;
 UPDATE auth.users SET last_sign_in_at=clock_timestamp() WHERE id=u;
END $seed$;
UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE escola_id='4089c237-b2f8-4317-b2d5-8a9db07284af' AND user_id='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"9de986e9-b0e1-4ac6-b9f0-a10d84086dfc","role":"authenticated","session_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","escola_id":"4089c237-b2f8-4317-b2d5-8a9db07284af"}',true);

DO $test$
DECLARE e uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; r jsonb; item jsonb;
BEGIN
 r:=public.klasse_pedagogical_teacher_directory_v1(e,'Docente QA inicial',1,50);
 item:=r#>'{items,0}';
 IF r#>>'{page,limit}' IS DISTINCT FROM '50' OR item->>'nome' IS DISTINCT FROM 'Docente QA inicial'
 OR item ? 'email' OR item ? 'last_login' OR item ? 'numero_bi'
 OR item#>>'{atribuicoes,0,turma_nome}' IS DISTINCT FROM 'Turma QA docente' OR item->>'carga_horaria_real' IS DISTINCT FROM '4' OR item->>'has_logged_in' IS DISTINCT FROM 'true'
 OR NOT (item ?& ARRAY['atribuicoes','carga_horaria_real','has_logged_in','access_state','credentials_allowed','pendencias_total'])
 THEN RAISE EXCEPTION 'DP_DIRECTORY_PROJECTION_INVALID: assignment %, load %, fields %, logged %', item#>>'{atribuicoes,0,turma_nome}', item->>'carga_horaria_real', (SELECT array_agg(v) FROM jsonb_object_keys(item) v), item->>'has_logged_in'; END IF;
 BEGIN
   PERFORM public.klasse_pedagogical_teacher_directory_v1('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce','',1,50);
   RAISE EXCEPTION 'DP_DIRECTORY_FOREIGN_ACCESS';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
DELETE FROM auth.sessions WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SET LOCAL ROLE authenticated;
DO $revoked$ BEGIN
 BEGIN
  PERFORM public.klasse_pedagogical_teacher_directory_v1('4089c237-b2f8-4317-b2d5-8a9db07284af','',1,50);
  RAISE EXCEPTION 'DP_DIRECTORY_REVOKED_ACCESS';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $revoked$;
RESET ROLE;
SELECT 'SCOPED_DIRECTORY_READ_NO_IDENTITY_FIELDS_FOREIGN_REVOKED_DENIED' AS verdict;
ROLLBACK;
