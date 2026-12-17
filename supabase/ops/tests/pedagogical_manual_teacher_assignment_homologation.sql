-- HOMOLOGATION ONLY. Run with both #735 candidates inside the same transaction.
BEGIN;
DO $only_homolog$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.escolas WHERE id='4089c237-b2f8-4317-b2d5-8a9db07284af' AND slug='klasse-homologacao-alfa')
 THEN RAISE EXCEPTION 'HOMOLOGATION_FIXTURE_REQUIRED'; END IF;
END $only_homolog$;
UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE escola_id='4089c237-b2f8-4317-b2d5-8a9db07284af' AND user_id='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc';
INSERT INTO public.teachers(escola_id,profile_id,nome_completo,genero,habilitacoes,vinculo_contratual,carga_horaria_maxima,turnos_disponiveis,is_diretor_turma) VALUES('4089c237-b2f8-4317-b2d5-8a9db07284af','d95db246-d4d5-4452-bb68-d92d66b3d7de','Docente QA inicial','M','Licenciatura','Efetivo',20,ARRAY['Manhã'],false);
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','9de986e9-b0e1-4ac6-b9f0-a10d84086dfc',clock_timestamp(),clock_timestamp());
UPDATE public.escola_users SET papel='admin_escola' WHERE escola_id='4089c237-b2f8-4317-b2d5-8a9db07284af' AND user_id='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc';
SELECT set_config('request.jwt.claims','{"sub":"9de986e9-b0e1-4ac6-b9f0-a10d84086dfc","role":"authenticated","session_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","escola_id":"4089c237-b2f8-4317-b2d5-8a9db07284af"}',true);
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true, enabled=true WHERE school_id='4089c237-b2f8-4317-b2d5-8a9db07284af';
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
 INSERT INTO public.turmas(escola_id,nome,ano_letivo_id,session_id,ano_letivo,curso_id,classe_id,nivel_ensino,classe_num,status_fecho,status_validacao)
 VALUES(e,'Turma QA docente',y,y,a,c,cl,'secundario',8,'ABERTO','ativo') RETURNING id INTO t;
 SELECT id INTO pr FROM public.professores WHERE escola_id=e AND profile_id=u ORDER BY id LIMIT 1;
 IF pr IS NULL THEN INSERT INTO public.professores(escola_id,profile_id) VALUES(e,u) RETURNING id INTO pr; END IF;
 UPDATE public.turma_disciplinas SET professor_id=NULL,carga_horaria_semanal=4 WHERE escola_id=e AND turma_id=t AND curso_matriz_id=m;
 IF NOT FOUND THEN INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal) VALUES(e,t,m,NULL,4); END IF;
 PERFORM set_config('klasse.qa.manual_turma',t::text,true);
 INSERT INTO public.turmas(escola_id,nome,ano_letivo_id,session_id,ano_letivo,curso_id,classe_id,nivel_ensino,classe_num,status_fecho,status_validacao)
 VALUES(e,'Turma QA lote',y,y,a,c,cl,'secundario',8,'ABERTO','ativo') RETURNING id INTO t;
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE turma_id=t AND curso_matriz_id=m) THEN
   INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,carga_horaria_semanal) VALUES(e,t,m,4);
 END IF;
 PERFORM set_config('klasse.qa.batch_turma',t::text,true);
 PERFORM set_config('klasse.qa.batch_subject',sd::text,true);
 PERFORM set_config('klasse.qa.manual_matrix',m::text,true);
 PERFORM set_config('klasse.qa.manual_teacher',pr::text,true);
 SELECT user_id INTO STRICT u FROM public.escola_users WHERE escola_id=e AND papel='secretaria';
 UPDATE public.escola_users SET papel='professor' WHERE escola_id=e AND user_id=u;
 INSERT INTO public.teachers(escola_id,profile_id,nome_completo,genero,habilitacoes,vinculo_contratual,carga_horaria_maxima,turnos_disponiveis,is_diretor_turma)
 VALUES(e,u,'Docente QA substituto','M','Licenciatura','Efetivo',20,ARRAY['Manhã'],false);
 SELECT id INTO pr FROM public.professores WHERE escola_id=e AND profile_id=u LIMIT 1;
 IF pr IS NULL THEN INSERT INTO public.professores(escola_id,profile_id) VALUES(e,u) RETURNING id INTO pr; END IF;
 PERFORM set_config('klasse.qa.replacement',pr::text,true);
END $seed$;
UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE escola_id='4089c237-b2f8-4317-b2d5-8a9db07284af' AND user_id='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"9de986e9-b0e1-4ac6-b9f0-a10d84086dfc","role":"authenticated","session_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","escola_id":"4089c237-b2f8-4317-b2d5-8a9db07284af"}',true);

DO $manual$ DECLARE
 e uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af';
 t uuid:=current_setting('klasse.qa.manual_turma')::uuid;
 m uuid:=current_setting('klasse.qa.manual_matrix')::uuid;
 p uuid:=current_setting('klasse.qa.manual_teacher')::uuid;
 batch_t uuid:=current_setting('klasse.qa.batch_turma')::uuid;
 replacement uuid:=current_setting('klasse.qa.replacement')::uuid;
 sd uuid:=current_setting('klasse.qa.batch_subject')::uuid; row jsonb; r text; n integer;
BEGIN
 row:=public.klasse_pedagogical_turma_assignment_read_v1(e,t)->0;
 IF row#>>'{disciplina,nome}' IS DISTINCT FROM 'Disciplina QA docente' OR row#>>'{professor,id}' IS NOT NULL THEN RAISE EXCEPTION 'BAD_INITIAL_PROJECTION %',row; END IF;
 SELECT mode INTO STRICT r FROM public.assign_professor_turma_disciplina_atomic(e,t,m,p,NULL,NULL);
 IF r IS DISTINCT FROM 'created' THEN RAISE EXCEPTION 'MANUAL_WRITE_NOT_CREATED %',r; END IF;
 row:=public.klasse_pedagogical_turma_assignment_read_v1(e,t)->0;
 IF row#>>'{professor,id}' IS DISTINCT FROM p::text THEN RAISE EXCEPTION 'MANUAL_WRITE_NOT_READ_BACK'; END IF;
 BEGIN
  PERFORM public.assign_professor_turmas_disciplina_batch(e,p,sd,jsonb_build_array(
    jsonb_build_object('turma_id',batch_t,'curso_matriz_id',m),
    jsonb_build_object('turma_id','ffffffff-ffff-4fff-8fff-ffffffffffff','curso_matriz_id',m)));
  RAISE EXCEPTION 'INVALID_BATCH_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF public.klasse_pedagogical_turma_assignment_read_v1(e,batch_t)#>>'{0,professor,id}' IS NOT NULL
 THEN RAISE EXCEPTION 'BATCH_PARTIAL_WRITE'; END IF;
 n:=public.assign_professor_turmas_disciplina_batch(e,p,sd,jsonb_build_array(
    jsonb_build_object('turma_id',batch_t,'curso_matriz_id',m)));
 row:=public.klasse_pedagogical_turma_assignment_read_v1(e,batch_t)->0;
 IF n <> 1 OR row#>>'{professor,id}' IS DISTINCT FROM p::text
 THEN RAISE EXCEPTION 'BATCH_NOT_PERSISTED %',n; END IF;
 PERFORM public.trocar_professor_turma_disciplina_atomic(e,t,m,p,replacement);
 row:=public.klasse_pedagogical_turma_assignment_read_v1(e,t)->0;
 IF row#>>'{professor,id}' IS DISTINCT FROM replacement::text THEN RAISE EXCEPTION 'SWAP_NOT_PERSISTED'; END IF;
 PERFORM public.remove_teacher_assignment_atomic(e,t,sd,replacement,'subject',NULL::uuid[]);
 row:=public.klasse_pedagogical_turma_assignment_read_v1(e,t)->0;
 IF row#>>'{professor,id}' IS NOT NULL THEN RAISE EXCEPTION 'REMOVAL_NOT_PERSISTED'; END IF;
END $manual$;
RESET ROLE;
SELECT 'OPEN_ASSIGN_BATCH_REPLACE_REMOVE' AS verdict;
ROLLBACK;