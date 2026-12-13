CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE SCHEMA internal; CREATE SCHEMA auth; CREATE SCHEMA klasse_private; CREATE SCHEMA cc_security;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.school',true),'')::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.live',true)='yes' $$;
CREATE FUNCTION public.klasse_institutional_membership_authority(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('user_id',auth.uid(),'school_id',$1,'membership_role',current_setting('test.role',true),'capabilities',CASE WHEN current_setting('test.cap',true)='yes' THEN '["attendance.read","calendar.read","schedules.read","students.read"]'::jsonb ELSE '[]'::jsonb END) $$;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.polo',true)='yes' $$;
CREATE FUNCTION klasse_private.pedagogical_operation_turma_scope(uuid,text,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.scope',true)='yes' $$;
CREATE FUNCTION public.fid(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
CREATE FUNCTION public.today_luanda() RETURNS date LANGUAGE sql STABLE AS $$ SELECT (statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date $$;
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano int,ativo boolean,arquivado_em timestamptz,data_inicio date,data_fim date);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,nome text,classe_id uuid,turno text,curso_id uuid,session_id uuid,ano_letivo_id uuid,ano_letivo int,status_validacao text DEFAULT 'ativo',status_fecho text DEFAULT 'ABERTO');
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,nome text);
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,curso_curriculo_id uuid,curso_id uuid,classe_id uuid,disciplina_id uuid,ativo boolean);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,professor_id uuid,curso_matriz_id uuid);
CREATE TABLE public.horario_versoes(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,status text);
CREATE TABLE public.quadro_horarios(id uuid PRIMARY KEY,escola_id uuid,versao_id uuid,turma_id uuid,disciplina_id uuid,professor_id uuid,slot_id uuid);
CREATE TABLE public.horario_slots(id uuid PRIMARY KEY,escola_id uuid,dia_semana int,inicio time,fim time,is_intervalo boolean);
CREATE TABLE public.aulas(id uuid PRIMARY KEY,escola_id uuid,turma_disciplina_id uuid,professor_id uuid,slot_id uuid,data date,status text,inicio_previsto time,fim_previsto time,inicio_real timestamptz,fim_real timestamptz);
CREATE TABLE public.frequencias(id uuid PRIMARY KEY,escola_id uuid,aula_id uuid,matricula_id uuid,data date,status text);
CREATE TABLE public.planos_aula(id uuid PRIMARY KEY,escola_id uuid,aula_id uuid,status text,tema text,updated_at timestamptz);
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY,escola_id uuid,nome text);
CREATE TABLE public.professores(id uuid PRIMARY KEY,escola_id uuid,nome text);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,session_id uuid,aluno_id uuid,ativo boolean,status text);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid,nome text,nome_completo text,deleted_at timestamptz);
CREATE FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $2<>public.fid(21203)$$;
CREATE FUNCTION internal.student_private_access_v1(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.names',true) IS DISTINCT FROM 'no'$$;
CREATE FUNCTION klasse_private.assert_pedagogical_student_projection(uuid) RETURNS void LANGUAGE plpgsql AS $$BEGIN IF current_setting('test.names',true)='no' THEN RAISE EXCEPTION 'names denied' USING ERRCODE='42501'; END IF; END$$;
CREATE FUNCTION cc_security.allowed_aluno(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.student_scope',true) IS DISTINCT FROM 'no'$$;
DO $$ DECLARE n text; BEGIN
 FOR n IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',n);
  EXECUTE format('CREATE POLICY tenant ON public.%I FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id())',n);
 END LOOP;
END $$;
GRANT USAGE ON SCHEMA auth,klasse_private,cc_security TO authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
INSERT INTO public.anos_letivos VALUES(fid(2),fid(1),2026,true,NULL,today_luanda()-10,today_luanda()+10),(fid(92),fid(91),2026,true,NULL,today_luanda()-10,today_luanda()+10);
INSERT INTO public.classes VALUES(fid(3),fid(1),'10.ª Classe'),(fid(93),fid(91),'Outra');
INSERT INTO public.turmas VALUES(fid(4),fid(1),'10.ª A',fid(3),'M',fid(5),fid(2),fid(2),2026,'ativo','ABERTO'),(fid(94),fid(91),'Outra escola',fid(93),'M',fid(95),fid(92),fid(92),2026,'ativo','ABERTO');
INSERT INTO public.curso_curriculos VALUES(fid(6),fid(1),fid(2),'published'),(fid(96),fid(91),fid(92),'published');
INSERT INTO public.curso_matriz VALUES(fid(7),fid(1),fid(6),fid(5),fid(3),fid(8),true),(fid(97),fid(91),fid(96),fid(95),fid(93),fid(98),true);
INSERT INTO public.disciplinas_catalogo VALUES(fid(8),fid(1),'Matemática'),(fid(98),fid(91),'Outra');
INSERT INTO public.professores VALUES(fid(9),fid(1),'Professor de teste'),(fid(99),fid(91),'Outro');
INSERT INTO public.turma_disciplinas VALUES(fid(10),fid(1),fid(4),fid(9),fid(7)),(fid(100),fid(91),fid(94),fid(99),fid(97));
INSERT INTO public.horario_versoes VALUES(fid(11),fid(1),fid(4),'publicada'),(fid(12),fid(1),fid(4),'draft'),(fid(101),fid(91),fid(94),'publicada');
INSERT INTO public.horario_slots VALUES(fid(13),fid(1),extract(isodow FROM today_luanda()),'08:00','08:45',false),(fid(14),fid(1),extract(isodow FROM today_luanda()),'09:00','09:45',false),(fid(15),fid(1),extract(isodow FROM today_luanda()),'10:00','10:15',true),(fid(16),fid(1),extract(isodow FROM today_luanda()),'11:00','11:45',false);
INSERT INTO public.quadro_horarios VALUES(fid(17),fid(1),fid(11),fid(4),fid(8),fid(9),fid(13)),(fid(18),fid(1),fid(11),fid(4),fid(8),fid(9),fid(14)),(fid(19),fid(1),fid(11),fid(4),fid(8),fid(9),fid(15)),(fid(20),fid(1),fid(12),fid(4),fid(8),fid(9),fid(16));
INSERT INTO public.aulas VALUES(fid(21),fid(1),fid(10),fid(9),fid(13),today_luanda(),'finalizada','08:00','08:45',NULL,NULL),(fid(22),fid(1),fid(10),fid(9),NULL,today_luanda(),'agendada',NULL,NULL,NULL,NULL),(fid(23),fid(1),fid(10),fid(9),NULL,today_luanda()-1,'finalizada',NULL,NULL,NULL,NULL),(fid(102),fid(91),fid(100),fid(99),NULL,today_luanda(),'finalizada',NULL,NULL,NULL,NULL);
-- More than 200 occurrences and 1,000 marks in the authorized school.
INSERT INTO public.aulas SELECT fid(1000+n),fid(1),fid(10),fid(9),NULL,today_luanda(),'finalizada',NULL,NULL,NULL,NULL FROM generate_series(1,201)n;
INSERT INTO public.frequencias SELECT fid(10000+n),fid(1),fid(21),fid(20000+n),today_luanda(),CASE WHEN n=1201 THEN 'falta' ELSE 'presente' END FROM generate_series(1,1201)n;
INSERT INTO public.frequencias VALUES(fid(24),fid(1),fid(22),fid(25),today_luanda(),'atraso');
INSERT INTO public.planos_aula VALUES(fid(26),fid(1),fid(21),'aprovado','Funções',now());
CREATE FUNCTION public.assert_true(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',label; END IF; END $$;
CREATE FUNCTION public.reject(sql text,expected text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN EXECUTE sql; RAISE EXCEPTION 'accepted forbidden call'; EXCEPTION WHEN OTHERS THEN IF SQLSTATE<>expected THEN RAISE; END IF; END $$;

CREATE VIEW public.vw_escola_estado_hoje WITH(security_invoker=true) AS SELECT escola_id,id AS session_id,(current_setting('test.holiday',true)='yes') IS TRUE AS hoje_bloqueado_pedagogico,'REGULAR'::text AS fase_operacional FROM public.anos_letivos WHERE ativo;
GRANT SELECT ON public.vw_escola_estado_hoje TO authenticated;

INSERT INTO public.alunos SELECT fid(30000+n),fid(1),'Aluno '||n,'Aluno '||n,NULL FROM generate_series(1,1203)n;
INSERT INTO public.matriculas SELECT fid(20000+n),fid(1),fid(4),fid(2),fid(30000+n),true,'ativo' FROM generate_series(1,1203)n;
-- Raw identity and roster inaccessible to the pedagogical principal.
CREATE POLICY raw_student_fence ON public.alunos AS RESTRICTIVE FOR SELECT TO authenticated USING(current_setting('test.role',true)<>'diretor_pedagogico');
CREATE POLICY raw_roster_fence ON public.matriculas AS RESTRICTIVE FOR SELECT TO authenticated USING(current_setting('test.role',true)<>'diretor_pedagogico');
