\set ON_ERROR_STOP on
-- Fixture disposable only: no historical migration replay.
CREATE SCHEMA auth;
CREATE SCHEMA internal;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE TABLE auth.users(id uuid PRIMARY KEY, deleted_at timestamptz, banned_until timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.actor',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.school',true),'')::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('fixture.live',true),'')='true' $$;
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,deleted_at timestamptz);
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text,PRIMARY KEY(escola_id,user_id));
CREATE TABLE public.professores(id uuid PRIMARY KEY,escola_id uuid NOT NULL,profile_id uuid NOT NULL,UNIQUE(escola_id,id));
CREATE TABLE public.teachers(id uuid PRIMARY KEY,escola_id uuid NOT NULL,profile_id uuid NOT NULL,is_diretor_turma boolean NOT NULL DEFAULT false,nome_completo text NOT NULL DEFAULT 'Docente');
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,ativo boolean NOT NULL,arquivado_em timestamptz);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,ano_letivo_id uuid NOT NULL,nome text NOT NULL,turno text,sala text,diretor_turma_id uuid,status_fecho text NOT NULL DEFAULT 'ABERTO',updated_at timestamptz,updated_by uuid,session_id uuid GENERATED ALWAYS AS (ano_letivo_id) STORED);
CREATE TABLE public.horario_versoes(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,status text,publicado_em timestamptz);
CREATE TABLE public.horario_eventos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,versao_id uuid REFERENCES public.horario_versoes(id) ON DELETE SET NULL,tipo text NOT NULL CHECK(tipo IN ('DRAFT_SAVE','PUBLISH','UNPUBLISH','DELETE_VERSION')),payload jsonb,created_by uuid,created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON public.horario_eventos(escola_id,turma_id,created_at DESC);
CREATE TABLE public.audit_logs(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,escola_id uuid,user_id uuid,actor_id uuid,acao text,tabela text,registro_id text,portal text,actor_role text,details jsonb,before jsonb,after jsonb);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,aluno_id uuid,ano_letivo integer,session_id uuid,ativo boolean,status text);
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,tipo text,numero smallint);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,disciplina_id uuid);
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY,nome text);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,curso_matriz_id uuid,conta_para_media_med boolean DEFAULT true);
CREATE TABLE internal.mv_boletim_por_matricula(escola_id uuid,matricula_id uuid,turma_id uuid,aluno_id uuid,ano_letivo integer,disciplina_id uuid,disciplina_nome text,trimestre smallint,nota_final numeric,status text,needs_config boolean,has_missing boolean,conta_para_media_med boolean DEFAULT true,total_avaliacoes bigint DEFAULT 1,missing_count bigint DEFAULT 0);
CREATE FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $fixture_eligible$ SELECT $3 <> '00000000-0000-0000-0000-000000000063'::uuid $fixture_eligible$;
CREATE FUNCTION internal.matricula_curricular_offers_v1(p_school uuid,p_enrollment uuid)
RETURNS TABLE(offering_id uuid,disciplina_id uuid,matrix_id uuid,obrigatoria boolean,selected boolean)
LANGUAGE sql STABLE AS $fixture_offers$
 SELECT td.id,cm.disciplina_id,cm.id,true,internal.matricula_curricular_eligible_v1(p_school,p_enrollment,td.id)
 FROM public.matriculas m JOIN public.turma_disciplinas td ON td.escola_id=m.escola_id AND td.turma_id=m.turma_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 WHERE m.id=p_enrollment AND m.escola_id=p_school
$fixture_offers$;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT SELECT ON public.turmas,public.professores,public.escola_users,public.anos_letivos TO authenticated;
ALTER TABLE public.turmas ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_read ON public.turmas FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
ALTER TABLE public.escola_users ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_membership ON public.escola_users FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id() AND user_id=auth.uid());
\ir ../../migration_candidates/class_direction_atomic_v1.sql

-- IDs: schools 1/2; actor 11; teachers 12/13/14; academic IDs 22/23/24.
INSERT INTO auth.users(id) SELECT ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid FROM generate_series(11,14) i;
INSERT INTO public.profiles(user_id) SELECT id FROM auth.users;
INSERT INTO public.escola_users VALUES
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011','admin_financeiro'),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012','professor'),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000013','professor'),
('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000014','professor');
INSERT INTO public.professores VALUES
('00000000-0000-0000-0000-000000000022','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012'),
('00000000-0000-0000-0000-000000000023','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000013'),
('00000000-0000-0000-0000-000000000024','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000014');
INSERT INTO public.teachers(id,escola_id,profile_id,is_diretor_turma) SELECT id,escola_id,profile_id,id='00000000-0000-0000-0000-000000000023' FROM public.professores;
INSERT INTO public.anos_letivos VALUES
('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000001',true,null),
('00000000-0000-0000-0000-000000000032','00000000-0000-0000-0000-000000000002',true,null),
('00000000-0000-0000-0000-000000000033','00000000-0000-0000-0000-000000000001',false,now());
INSERT INTO public.turmas(id,escola_id,ano_letivo_id,nome,status_fecho) VALUES
('00000000-0000-0000-0000-000000000041','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000031','A','ABERTO'),
('00000000-0000-0000-0000-000000000042','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000032','B','ABERTO'),
('00000000-0000-0000-0000-000000000043','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000031','C','FECHADO'),
('00000000-0000-0000-0000-000000000044','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000033','D','ABERTO');

INSERT INTO public.horario_versoes VALUES
('00000000-0000-0000-0000-000000000111','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000041','publicada','2026-12-01T10:00:00Z'),
('00000000-0000-0000-0000-000000000112','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000042','publicada','2026-12-01T10:00:00Z');
-- Two grades: one eligible, one no longer eligible; third grade belongs to another class.
INSERT INTO public.matriculas VALUES
('00000000-0000-0000-0000-000000000051','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000041','00000000-0000-0000-0000-000000000071',2026,'00000000-0000-0000-0000-000000000031',true,'ativo'),
('00000000-0000-0000-0000-000000000052','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000043','00000000-0000-0000-0000-000000000072',2026,'00000000-0000-0000-0000-000000000031',true,'ativo');
INSERT INTO public.periodos_letivos VALUES
('00000000-0000-0000-0000-000000000081','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000031','TRIMESTRE',1),
('00000000-0000-0000-0000-000000000082','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000033','TRIMESTRE',1);
INSERT INTO public.curso_matriz VALUES
('00000000-0000-0000-0000-000000000091','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000101'),
('00000000-0000-0000-0000-000000000092','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000102');
INSERT INTO public.disciplinas_catalogo VALUES
('00000000-0000-0000-0000-000000000101','Matemática'),('00000000-0000-0000-0000-000000000102','Optativa');
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id) VALUES
('00000000-0000-0000-0000-000000000061','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000041','00000000-0000-0000-0000-000000000091'),
('00000000-0000-0000-0000-000000000063','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000041','00000000-0000-0000-0000-000000000092');
INSERT INTO internal.mv_boletim_por_matricula(escola_id,matricula_id,turma_id,aluno_id,ano_letivo,disciplina_id,disciplina_nome,trimestre,nota_final,status,needs_config,has_missing)
SELECT m.escola_id,m.id,m.turma_id,m.aluno_id,m.ano_letivo,cm.disciplina_id,'Disciplina',1,14,null,false,false
FROM public.matriculas m CROSS JOIN public.curso_matriz cm;
-- Additional eligible students: one incomplete, another without snapshot.
INSERT INTO public.matriculas VALUES
('00000000-0000-0000-0000-000000000053','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000041','00000000-0000-0000-0000-000000000073',2026,'00000000-0000-0000-0000-000000000031',true,'ativo'),
('00000000-0000-0000-0000-000000000054','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000041','00000000-0000-0000-0000-000000000074',2026,'00000000-0000-0000-0000-000000000031',true,'ativo');
INSERT INTO internal.mv_boletim_por_matricula(escola_id,matricula_id,turma_id,aluno_id,ano_letivo,disciplina_id,disciplina_nome,trimestre,nota_final,status,needs_config,has_missing,conta_para_media_med,total_avaliacoes,missing_count)
SELECT m.escola_id,m.id,m.turma_id,m.aluno_id,m.ano_letivo,'00000000-0000-0000-0000-000000000101','Matemática',1,8,null,false,true,true,3,2
FROM public.matriculas m WHERE m.id='00000000-0000-0000-0000-000000000053';
SET ROLE authenticated;
SELECT set_config('fixture.school','00000000-0000-0000-0000-000000000001',false);
SELECT set_config('fixture.actor','00000000-0000-0000-0000-000000000011',false);
SELECT set_config('fixture.live','true',false);
DO $$
DECLARE s uuid:='00000000-0000-0000-0000-000000000001'; y uuid:='00000000-0000-0000-0000-000000000031';
 t uuid:='00000000-0000-0000-0000-000000000041'; p uuid:='00000000-0000-0000-0000-000000000022'; q uuid:='00000000-0000-0000-0000-000000000023';
 r jsonb; v uuid:='00000000-0000-0000-0000-000000000111'; req uuid:='00000000-0000-0000-0000-000000000121'; stale_req uuid:='00000000-0000-0000-0000-000000000122'; ts timestamptz:='2026-12-01T10:00:00Z'; msg text:='Trocar a aula de terça para quinta.';
 m uuid:='00000000-0000-0000-0000-000000000051'; term uuid:='00000000-0000-0000-0000-000000000081';
BEGIN
 IF (SELECT count(*) FROM public.list_class_director_candidates(s,'',0))<>2 THEN RAISE EXCEPTION 'candidate list not scoped to school'; END IF;
 IF (SELECT count(*) FROM public.list_class_director_candidates(s,'inexistente',0))<>0 THEN RAISE EXCEPTION 'candidate search failed'; END IF;
 IF (SELECT count(*) FROM public.list_class_director_candidates(s,'',1))<>1 THEN RAISE EXCEPTION 'candidate pagination failed'; END IF;
 r:=public.set_class_director_atomic(s,y,t,p,null);
 IF r->>'changed'<>'true' THEN RAISE EXCEPTION 'initial assignment failed'; END IF;
 r:=public.list_teacher_class_direction(s,'00000000-0000-0000-0000-000000000012','',0);
 IF r->>'professor_id'<>p::text OR jsonb_array_length(r->'items')<>1 OR r->'items'->0->>'assigned'<>'true'
 THEN RAISE EXCEPTION 'teacher profile did not reflect canonical assignment: %',r; END IF;
 BEGIN PERFORM public.list_teacher_class_direction(s,'00000000-0000-0000-0000-000000000014','',0); RAISE EXCEPTION 'foreign teacher listed'; EXCEPTION WHEN no_data_found THEN NULL; END;

 r:=public.set_class_director_atomic(s,y,t,p,null);
 IF r->>'changed'<>'false' THEN RAISE EXCEPTION 'retry was not idempotent'; END IF;
 BEGIN PERFORM public.set_class_director_atomic(s,y,t,q,null); RAISE EXCEPTION 'stale CAS accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.set_class_director_atomic(s,y,t,'00000000-0000-0000-0000-000000000024',p); RAISE EXCEPTION 'foreign teacher accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM public.set_class_director_atomic(s,y,'00000000-0000-0000-0000-000000000042',p,null); RAISE EXCEPTION 'foreign class accepted'; EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN PERFORM public.set_class_director_atomic(s,y,'00000000-0000-0000-0000-000000000043',p,null); RAISE EXCEPTION 'closed class accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM public.set_class_director_atomic(s,'00000000-0000-0000-0000-000000000033','00000000-0000-0000-0000-000000000044',p,null); RAISE EXCEPTION 'closed year accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM set_config('fixture.actor','00000000-0000-0000-0000-000000000012',false);
 r:=public.class_timetable_proposals(s,y,t,'submit',req,v,msg,p_published_at=>ts);
 IF r->>'created'<>'true' THEN RAISE EXCEPTION 'proposal missing'; END IF;
 r:=public.class_timetable_proposals(s,y,t,'submit',req,v,msg,p_published_at=>ts);
 IF r->>'created'<>'false' THEN RAISE EXCEPTION 'proposal retry duplicated'; END IF;
 r:=public.class_timetable_proposals(s,y,t,'list');
 IF jsonb_array_length(r->'items')<>1 OR r->'items'->0->>'status'<>'pending' THEN RAISE EXCEPTION 'proposal not listed'; END IF;
 BEGIN PERFORM public.class_timetable_proposals(s,y,t,'decide',req,p_decision=>'accepted'); RAISE EXCEPTION 'director decided own proposal'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.class_timetable_proposals(s,y,t,'submit',stale_req,v,msg,p_published_at=>ts-interval '1 day'); RAISE EXCEPTION 'stale publication accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.class_timetable_proposals(s,y,'00000000-0000-0000-0000-000000000042','list'); RAISE EXCEPTION 'foreign class proposals visible'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.list_teacher_class_direction(s,'00000000-0000-0000-0000-000000000012','',0); RAISE EXCEPTION 'teacher accessed manager profile assignments'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.list_class_director_candidates(s,'',0); RAISE EXCEPTION 'teacher accessed manager list'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF (SELECT count(*) FROM public.read_my_directed_classes(s,y))<>1 THEN RAISE EXCEPTION 'director cannot see own class'; END IF;
 IF (SELECT count(*) FROM public.read_directed_student_grades(s,y,t,m,term))<>1 THEN RAISE EXCEPTION 'grade eligibility failed'; END IF;
 IF (SELECT nota_final FROM public.read_directed_student_grades(s,y,t,m,term))<>14 THEN RAISE EXCEPTION 'canonical grade not preserved'; END IF;
 r:=public.read_directed_class_overview(s,y,t,term);
 IF (r->>'alunos')::int<>3 OR (r->>'alunos_com_notas_pendentes')::int<>1 OR (r->>'disciplinas_com_notas_pendentes')::int<>1 THEN RAISE EXCEPTION 'incorrect class overview: %',r; END IF;
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'disciplinas') x
 WHERE x->>'nome'='Matemática' AND (x->>'elegiveis')::int=3 AND (x->>'classificados')::int=1
 AND (x->>'media')::numeric=14 AND (x->>'notas_pendentes')::int=2 AND (x->>'sem_resumo')::int=1)
 THEN RAISE EXCEPTION 'partial grade or absent projection incorrectly counted: %',r; END IF;
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'disciplinas') x WHERE x->>'nome'='Optativa' AND (x->>'elegiveis')::int=0) THEN RAISE EXCEPTION 'ineligible subject counted'; END IF;
 BEGIN PERFORM public.read_directed_class_overview(s,y,'00000000-0000-0000-0000-000000000043',term); RAISE EXCEPTION 'foreign class summary accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.read_directed_class_overview(s,y,t,'00000000-0000-0000-0000-000000000082'); RAISE EXCEPTION 'wrong summary term accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.read_directed_student_grades(s,y,t,'00000000-0000-0000-0000-000000000052',term); RAISE EXCEPTION 'foreign enrolment accepted'; EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN PERFORM public.read_directed_student_grades(s,y,t,m,'00000000-0000-0000-0000-000000000082'); RAISE EXCEPTION 'foreign period accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.set_class_director_atomic(s,y,t,q,p); RAISE EXCEPTION 'teacher modified assignment'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.actor','00000000-0000-0000-0000-000000000013',false);
 IF (SELECT count(*) FROM public.read_my_directed_classes(s,y))<>0 THEN RAISE EXCEPTION 'legacy flag granted access'; END IF;
 BEGIN PERFORM public.class_timetable_proposals(s,y,t,'submit',stale_req,v,msg,p_published_at=>ts); RAISE EXCEPTION 'ordinary teacher submitted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.read_directed_student_grades(s,y,t,m,term); RAISE EXCEPTION 'legacy flag granted grades'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.actor','00000000-0000-0000-0000-000000000011',false);
 BEGIN PERFORM public.class_timetable_proposals(s,y,t,'decide',req,p_decision=>'accepted'); RAISE EXCEPTION 'empty acceptance reason accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.class_timetable_proposals(s,y,t,'decide',req,p_message=>E' \t\n ',p_decision=>'rejected'); RAISE EXCEPTION 'blank rejection reason accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 r:=public.class_timetable_proposals(s,y,t,'decide',req,p_message=>'Ajuste aprovado',p_decision=>'accepted');
 IF r->>'changed'<>'true' THEN RAISE EXCEPTION 'decision failed'; END IF;
 r:=public.class_timetable_proposals(s,y,t,'decide',req,p_message=>'Ajuste aprovado',p_decision=>'accepted');
 IF r->>'changed'<>'false' THEN RAISE EXCEPTION 'decision retry duplicated'; END IF;
 BEGIN PERFORM public.class_timetable_proposals(s,y,t,'decide',req,p_message=>'Recusada',p_decision=>'rejected'); RAISE EXCEPTION 'decision changed'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 r:=public.class_timetable_proposals(s,y,t,'list');
 IF r->'items'->0->>'status'<>'accepted' OR r->'items'->0->>'response' IS DISTINCT FROM 'Ajuste aprovado' THEN RAISE EXCEPTION 'decision not visible'; END IF;
 PERFORM set_config('fixture.live','false',false);
 BEGIN PERFORM public.class_timetable_proposals(s,y,t,'list'); RAISE EXCEPTION 'revoked session listed proposals'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.set_class_director_atomic(s,y,t,q,p); RAISE EXCEPTION 'revoked session accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.live','true',false);
 PERFORM public.set_class_director_atomic(s,y,t,q,p);
 r:=public.list_teacher_class_direction(s,'00000000-0000-0000-0000-000000000012','',0);
 IF r->'items'->0->>'assigned'<>'false' OR r->'items'->0->>'diretor_turma_id'<>q::text THEN RAISE EXCEPTION 'replacement not reflected in old profile'; END IF;
 r:=public.list_teacher_class_direction(s,'00000000-0000-0000-0000-000000000013','',0);
 IF r->'items'->0->>'assigned'<>'true' THEN RAISE EXCEPTION 'replacement not reflected in new profile'; END IF;
 PERFORM set_config('fixture.actor','00000000-0000-0000-0000-000000000012',false);
 IF (SELECT count(*) FROM public.read_my_directed_classes(s,y))<>0 THEN RAISE EXCEPTION 'previous director retained access'; END IF;
 BEGIN PERFORM public.read_directed_student_grades(s,y,t,m,term); RAISE EXCEPTION 'previous director retained grades'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.class_timetable_proposals(s,y,t,'list'); RAISE EXCEPTION 'previous director retained proposals'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.read_directed_class_overview(s,y,t,term); RAISE EXCEPTION 'previous director retained overview'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.actor','00000000-0000-0000-0000-000000000011',false);
 PERFORM public.set_class_director_atomic(s,y,t,null,q);
 IF has_column_privilege('authenticated','public.turmas','diretor_turma_id','UPDATE') THEN RAISE EXCEPTION 'direct write allowed'; END IF;
 IF has_function_privilege('anon','public.read_directed_class_overview(uuid,uuid,uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'anon overview RPC allowed'; END IF;
 IF has_function_privilege('anon','public.read_directed_student_grades(uuid,uuid,uuid,uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'anon grade RPC allowed'; END IF;
 IF has_table_privilege('authenticated',(SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='internal' AND c.relname='mv_boletim_por_matricula'),'SELECT') THEN RAISE EXCEPTION 'private projection granted'; END IF;
 IF has_function_privilege('anon','public.set_class_director_atomic(uuid,uuid,uuid,uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'anon RPC allowed'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.horario_eventos)<>2 THEN RAISE EXCEPTION 'proposal/decision duplicate'; END IF;
 IF (SELECT count(*) FROM public.horario_versoes WHERE status='publicada')<>2 OR EXISTS(SELECT 1 FROM public.horario_versoes WHERE publicado_em<>'2026-12-01T10:00:00Z'::timestamptz) THEN RAISE EXCEPTION 'official timetable mutated'; END IF;
 IF has_function_privilege('anon','public.list_teacher_class_direction(uuid,uuid,text,integer)','EXECUTE') THEN RAISE EXCEPTION 'anon teacher direction lookup granted'; END IF;
 IF has_table_privilege('authenticated','public.horario_eventos','INSERT') THEN RAISE EXCEPTION 'event direct insert granted'; END IF;
 IF has_function_privilege('anon','public.class_timetable_proposals(uuid,uuid,uuid,text,uuid,uuid,text,text,timestamptz,timestamptz)','EXECUTE') THEN RAISE EXCEPTION 'anon proposal RPC granted'; END IF;
 IF (SELECT count(*) FROM public.audit_logs)<>3 THEN RAISE EXCEPTION 'expected precisely three audit rows'; END IF;
 IF EXISTS (SELECT 1 FROM public.turmas WHERE diretor_turma_id IS NOT NULL) THEN RAISE EXCEPTION 'removal failed'; END IF;
END $$;
SELECT 'class_direction_atomic_pg17: OK';
