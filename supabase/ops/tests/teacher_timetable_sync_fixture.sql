-- Extends the disposable teacher-assignment schema AFTER workload migration.
-- All identities are synthetic. Never run on a live project.
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('role',current_setting('request.jwt.claim.role',true)) $$;
CREATE FUNCTION public.sync_fixture_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE STRICT AS $$ SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
ALTER TABLE public.profiles ADD COLUMN deleted_at timestamptz;
ALTER TABLE public.turmas ADD COLUMN ano_letivo_id uuid, ADD COLUMN status_validacao text;
ALTER TABLE public.curso_matriz ADD COLUMN entra_no_horario boolean DEFAULT true;
ALTER TABLE public.turma_disciplinas ADD COLUMN entra_no_horario boolean DEFAULT true;
ALTER TABLE public.horario_versoes ALTER COLUMN id SET DEFAULT gen_random_uuid(), ADD COLUMN publicado_em timestamptz, ADD COLUMN updated_at timestamptz DEFAULT now();
ALTER TABLE public.quadro_horarios ALTER COLUMN id SET DEFAULT gen_random_uuid(), ADD COLUMN sala_id uuid;
ALTER TABLE public.audit_logs ADD COLUMN action text, ADD COLUMN entity text, ADD COLUMN entity_id text;
CREATE UNIQUE INDEX sync_fixture_one_published ON public.horario_versoes(escola_id,turma_id) WHERE status='publicada';
ALTER TABLE public.quadro_horarios ADD CONSTRAINT sync_fixture_version_fk FOREIGN KEY(versao_id) REFERENCES public.horario_versoes(id) ON DELETE CASCADE,
 ADD CONSTRAINT sync_fixture_slot_unique UNIQUE(turma_id,slot_id,versao_id);
CREATE TABLE public.horario_eventos(escola_id uuid,turma_id uuid,versao_id uuid,tipo text,payload jsonb);
CREATE FUNCTION public.log_horario_event(uuid,uuid,uuid,text,jsonb) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ INSERT INTO public.horario_eventos VALUES($1,$2,$3,$4,$5) $$;

INSERT INTO public.profiles(user_id,nome,role,escola_id,current_escola_id) VALUES
(sync_fixture_id(100),'Secretaria A','admin',sync_fixture_id(1),sync_fixture_id(1)),
(sync_fixture_id(101),'Secretaria B','admin',sync_fixture_id(2),sync_fixture_id(2)),
(sync_fixture_id(190),'Professor A','professor',sync_fixture_id(1),sync_fixture_id(1)),
(sync_fixture_id(191),'Professor B','professor',sync_fixture_id(1),sync_fixture_id(1)),
(sync_fixture_id(192),'Professor C','professor',sync_fixture_id(1),sync_fixture_id(1)),
(sync_fixture_id(193),'Professor D','professor',sync_fixture_id(2),sync_fixture_id(2));
INSERT INTO public.escola_users(escola_id,user_id,papel,role) VALUES
(sync_fixture_id(1),sync_fixture_id(100),'secretaria','staff'),
(sync_fixture_id(2),sync_fixture_id(101),'secretaria','staff');
INSERT INTO public.professores(id,escola_id,profile_id)
SELECT sync_fixture_id(n),sync_fixture_id(CASE WHEN n=93 THEN 2 ELSE 1 END),sync_fixture_id(n+100) FROM generate_series(90,93) n;
INSERT INTO public.teachers(escola_id,profile_id,nome_completo,carga_horaria_maxima)
SELECT sync_fixture_id(CASE WHEN n=93 THEN 2 ELSE 1 END),sync_fixture_id(n+100),'Teacher '||n,CASE WHEN n=92 THEN 1 ELSE 20 END FROM generate_series(90,93) n;
INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio) VALUES
(sync_fixture_id(10),sync_fixture_id(1),2026,true,'2026-09-01'),
(sync_fixture_id(11),sync_fixture_id(1),2025,false,'2025-09-01'),
(sync_fixture_id(12),sync_fixture_id(2),2026,true,'2026-09-01');
INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,curso_id,classe_id,nome,turno,status_validacao,tempo_lectivo_minutos)
SELECT sync_fixture_id(n),sync_fixture_id(CASE WHEN n=23 THEN 2 ELSE 1 END),
 sync_fixture_id(CASE WHEN n=22 THEN 11 WHEN n=23 THEN 12 ELSE 10 END),
 sync_fixture_id(CASE WHEN n=22 THEN 11 WHEN n=23 THEN 12 ELSE 10 END),
 sync_fixture_id(31),sync_fixture_id(30),'Turma '||n,'M','ativo',45 FROM generate_series(20,27) n;
INSERT INTO public.curso_curriculos(id,escola_id,ano_letivo_id,curso_id,classe_id,status,version) VALUES
(sync_fixture_id(40),sync_fixture_id(1),sync_fixture_id(10),sync_fixture_id(31),sync_fixture_id(30),'published',1),
(sync_fixture_id(41),sync_fixture_id(1),sync_fixture_id(11),sync_fixture_id(31),sync_fixture_id(30),'published',1),
(sync_fixture_id(42),sync_fixture_id(2),sync_fixture_id(12),sync_fixture_id(31),sync_fixture_id(30),'published',1);
INSERT INTO public.disciplinas_catalogo(id,escola_id,nome) VALUES
(sync_fixture_id(60),sync_fixture_id(1),'Matemática'),(sync_fixture_id(61),sync_fixture_id(1),'História'),
(sync_fixture_id(62),sync_fixture_id(2),'Matemática');
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria_semanal,ativo,entra_no_horario) VALUES
(sync_fixture_id(50),sync_fixture_id(1),sync_fixture_id(31),sync_fixture_id(30),sync_fixture_id(60),sync_fixture_id(40),2,true,true),
(sync_fixture_id(51),sync_fixture_id(1),sync_fixture_id(31),sync_fixture_id(30),sync_fixture_id(61),sync_fixture_id(40),2,true,true),
(sync_fixture_id(52),sync_fixture_id(2),sync_fixture_id(31),sync_fixture_id(30),sync_fixture_id(62),sync_fixture_id(42),2,true,true),
(sync_fixture_id(53),sync_fixture_id(1),sync_fixture_id(31),sync_fixture_id(30),sync_fixture_id(60),sync_fixture_id(41),2,true,true);
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal)
SELECT sync_fixture_id(200+n),sync_fixture_id(CASE WHEN n=23 THEN 2 ELSE 1 END),sync_fixture_id(n),
 sync_fixture_id(CASE WHEN n=22 THEN 53 WHEN n=23 THEN 52 ELSE 50 END),NULL,2 FROM generate_series(20,27) n;
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal)
VALUES(sync_fixture_id(240),sync_fixture_id(1),sync_fixture_id(20),sync_fixture_id(51),NULL,2);
UPDATE public.turma_disciplinas SET carga_horaria_semanal=1 WHERE turma_id=sync_fixture_id(25);

INSERT INTO public.horario_slots(id,escola_id,dia_semana,inicio,fim,is_intervalo,turno_id) VALUES
(sync_fixture_id(70),sync_fixture_id(1),1,'08:00','08:45',false,'matinal'),
(sync_fixture_id(71),sync_fixture_id(1),1,'08:45','09:30',false,'matinal'),
(sync_fixture_id(72),sync_fixture_id(1),1,'08:30','09:15',false,'matinal'),
(sync_fixture_id(73),sync_fixture_id(1),2,'08:00','08:45',false,'matinal'),
(sync_fixture_id(74),sync_fixture_id(1),2,'08:45','09:30',false,'matinal'),
(sync_fixture_id(75),sync_fixture_id(1),3,'08:00','08:45',false,'matinal'),
(sync_fixture_id(76),sync_fixture_id(2),1,'08:00','08:45',false,'matinal'),
(sync_fixture_id(77),sync_fixture_id(1),4,'08:00','08:45',false,'matinal'),
(sync_fixture_id(78),sync_fixture_id(1),5,'08:00','08:45',false,'matinal');
-- Version 80 is the original, 81 is an existing draft. 82 is historical,
-- 83 overlaps with turma 20, 84 belongs to the other tenant, 85 has a
-- pre-scheduled third teacher, 86 exceeds the actual slot limit on assignment.
INSERT INTO public.horario_versoes(id,escola_id,turma_id,status) VALUES
(sync_fixture_id(80),sync_fixture_id(1),sync_fixture_id(20),'publicada'),
(sync_fixture_id(81),sync_fixture_id(1),sync_fixture_id(20),'draft'),
(sync_fixture_id(82),sync_fixture_id(1),sync_fixture_id(22),'publicada'),
(sync_fixture_id(83),sync_fixture_id(1),sync_fixture_id(21),'publicada'),
(sync_fixture_id(84),sync_fixture_id(2),sync_fixture_id(23),'publicada'),
(sync_fixture_id(85),sync_fixture_id(1),sync_fixture_id(24),'publicada'),
(sync_fixture_id(86),sync_fixture_id(1),sync_fixture_id(25),'publicada'),
(sync_fixture_id(87),sync_fixture_id(1),sync_fixture_id(26),'publicada'),
(sync_fixture_id(88),sync_fixture_id(1),sync_fixture_id(27),'draft');
INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,professor_id,sala_id,slot_id,versao_id) VALUES
(sync_fixture_id(1),sync_fixture_id(20),sync_fixture_id(60),NULL,sync_fixture_id(300),sync_fixture_id(70),sync_fixture_id(80)),
(sync_fixture_id(1),sync_fixture_id(20),sync_fixture_id(61),NULL,sync_fixture_id(300),sync_fixture_id(71),sync_fixture_id(80)),
(sync_fixture_id(1),sync_fixture_id(20),sync_fixture_id(60),sync_fixture_id(90),sync_fixture_id(300),sync_fixture_id(70),sync_fixture_id(81)),
(sync_fixture_id(1),sync_fixture_id(20),sync_fixture_id(61),NULL,sync_fixture_id(300),sync_fixture_id(71),sync_fixture_id(81)),
(sync_fixture_id(1),sync_fixture_id(22),sync_fixture_id(60),sync_fixture_id(90),sync_fixture_id(300),sync_fixture_id(70),sync_fixture_id(82)),
(sync_fixture_id(1),sync_fixture_id(21),sync_fixture_id(60),NULL,NULL,sync_fixture_id(72),sync_fixture_id(83)),
(sync_fixture_id(2),sync_fixture_id(23),sync_fixture_id(62),NULL,NULL,sync_fixture_id(76),sync_fixture_id(84)),
(sync_fixture_id(1),sync_fixture_id(24),sync_fixture_id(60),sync_fixture_id(91),NULL,sync_fixture_id(75),sync_fixture_id(85)),
(sync_fixture_id(1),sync_fixture_id(25),sync_fixture_id(60),NULL,NULL,sync_fixture_id(73),sync_fixture_id(86)),
(sync_fixture_id(1),sync_fixture_id(25),sync_fixture_id(60),NULL,NULL,sync_fixture_id(74),sync_fixture_id(86)),
(sync_fixture_id(1),sync_fixture_id(26),sync_fixture_id(60),NULL,NULL,sync_fixture_id(77),sync_fixture_id(87));
GRANT USAGE ON SCHEMA public,auth TO authenticated,anon;
GRANT SELECT ON public.turma_disciplinas,public.turma_disciplinas_professores,public.horario_versoes,public.quadro_horarios,public.audit_logs TO authenticated;
GRANT INSERT,UPDATE,DELETE ON public.turma_disciplinas,public.turma_disciplinas_professores TO authenticated;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO authenticated;
ALTER TABLE public.turma_disciplinas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.turma_disciplinas_professores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.horario_versoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quadro_horarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY sync_td_tenant ON public.turma_disciplinas TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id());
CREATE POLICY sync_tdp_tenant ON public.turma_disciplinas_professores TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id());
CREATE POLICY sync_versions_tenant ON public.horario_versoes TO authenticated USING(escola_id=public.current_tenant_escola_id());
CREATE POLICY sync_rows_tenant ON public.quadro_horarios TO authenticated USING(escola_id=public.current_tenant_escola_id());
CREATE POLICY sync_audit_tenant ON public.audit_logs TO authenticated USING(escola_id=public.current_tenant_escola_id());
