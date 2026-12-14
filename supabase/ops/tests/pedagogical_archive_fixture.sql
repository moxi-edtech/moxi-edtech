-- Synthetic historical year and schema augmentation. No hosted replay.
ALTER TABLE public.turmas ADD COLUMN IF NOT EXISTS turma_codigo text;
ALTER TABLE public.curso_curriculos ADD COLUMN IF NOT EXISTS version integer DEFAULT 1,ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
ALTER TABLE public.curso_matriz ADD COLUMN IF NOT EXISTS carga_horaria_semanal integer,ADD COLUMN IF NOT EXISTS ordem integer;
ALTER TABLE public.frequencia_status_periodo ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid();
CREATE TABLE public.horario_versoes(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,status text,publicado_em timestamptz,created_at timestamptz DEFAULT now());
CREATE TABLE public.horario_slots(id uuid PRIMARY KEY,escola_id uuid,dia_semana integer,ordem integer,inicio time,fim time,is_intervalo boolean);
CREATE TABLE public.quadro_horarios(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,versao_id uuid,slot_id uuid,disciplina_id uuid);
INSERT INTO auth.users(id) VALUES('10000000-0000-4000-8000-000000000009');
INSERT INTO public.profiles(user_id,role,escola_id) VALUES('10000000-0000-4000-8000-000000000009','diretor_pedagogico','00000000-0000-4000-8000-000000000001');
INSERT INTO public.escola_users(escola_id,user_id,tenant_type,papel) VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','k12','diretor_pedagogico');
INSERT INTO auth.sessions(id,user_id) VALUES('10000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000009');
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('00000000-0000-4000-8000-000000000001',true);
INSERT INTO public.anos_letivos(id,escola_id,ativo,data_inicio,data_fim,ano) VALUES
 ('f8670000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000001',false,'2025-09-01','2026-07-31',2025);
INSERT INTO public.turmas(id,escola_id,ano_letivo_id,session_id,ano_letivo,nome,turma_codigo,classe_id,curso_id,turno,status_validacao,status_fecho)
 SELECT ('f8670000-0000-4000-8000-'||lpad((100+i)::text,12,'0'))::uuid,'00000000-0000-4000-8000-000000000001','f8670000-0000-4000-8000-000000000010','f8670000-0000-4000-8000-000000000010',2025,
 'Arquivo turma '||lpad(i::text,2,'0'),'ARQ-'||i,t.classe_id,t.curso_id,t.turno,'ativo','FECHADO'
 FROM generate_series(1,26) i CROSS JOIN public.turmas t WHERE t.id='80000000-0000-4000-8000-000000000001';
INSERT INTO public.periodos_letivos(id,escola_id,ano_letivo_id,tipo,numero,data_inicio,data_fim,peso)
 SELECT ('f8670000-0000-4000-8000-'||lpad((20+i)::text,12,'0'))::uuid,'00000000-0000-4000-8000-000000000001','f8670000-0000-4000-8000-000000000010','TRIMESTRE',i,
 CASE i WHEN 1 THEN DATE '2025-09-01' WHEN 2 THEN DATE '2026-01-01' ELSE DATE '2026-04-01' END,
 CASE i WHEN 1 THEN DATE '2025-12-15' WHEN 2 THEN DATE '2026-03-31' ELSE DATE '2026-07-31' END,CASE WHEN i=3 THEN 34 ELSE 33 END
 FROM generate_series(1,3) i;
INSERT INTO public.pautas_oficiais(id,escola_id,turma_id,periodo_letivo_id,tipo,status,pdf_path,hash,generated_at) VALUES
 ('f8670000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000001','f8670000-0000-4000-8000-000000000101','f8670000-0000-4000-8000-000000000021','trimestral','SUCCESS',
 '00000000-0000-4000-8000-000000000001/f8670000-0000-4000-8000-000000000101/f8670000-0000-4000-8000-000000000021/historica.pdf',repeat('a',64),now());
INSERT INTO storage.objects(bucket_id,name) SELECT 'pautas_oficiais_fechadas',pdf_path FROM public.pautas_oficiais WHERE id='f8670000-0000-4000-8000-000000000030';
INSERT INTO storage.objects(bucket_id,name) VALUES('pautas_oficiais_fechadas','00000000-0000-4000-8000-000000000001/unregistered-historical.pdf');
CREATE TABLE IF NOT EXISTS public.historico_anos(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,ano_letivo_id uuid,ano_letivo integer,turma_id uuid,matricula_id uuid);
UPDATE public.alunos SET responsavel_financeiro_nif='SECRET_F867_NIF';

INSERT INTO public.alunos(id,escola_id,nome,nome_completo,numero_processo,responsavel_financeiro_nif)
 VALUES('f8670000-0000-4000-8000-000000000060','00000000-0000-4000-8000-000000000001','Aluno histórico','Aluno histórico','F867-001','SECRET_F867_NIF');
INSERT INTO public.matriculas(id,escola_id,session_id,turma_id,aluno_id,ativo,status,ano_letivo)
 VALUES('f8670000-0000-4000-8000-000000000061','00000000-0000-4000-8000-000000000001','f8670000-0000-4000-8000-000000000010','f8670000-0000-4000-8000-000000000101','f8670000-0000-4000-8000-000000000060',false,'concluido',2025);
INSERT INTO public.historico_anos(id,escola_id,aluno_id,ano_letivo_id,ano_letivo,turma_id,matricula_id) VALUES('f8670000-0000-4000-8000-000000000062','00000000-0000-4000-8000-000000000001','f8670000-0000-4000-8000-000000000060','f8670000-0000-4000-8000-000000000010',2025,'f8670000-0000-4000-8000-000000000101','f8670000-0000-4000-8000-000000000061');
INSERT INTO public.disciplinas_catalogo(id,escola_id,nome) VALUES('f8670000-0000-4000-8000-000000000055','00000000-0000-4000-8000-000000000001','Disciplina histórica');
INSERT INTO public.curso_curriculos(id,escola_id,ano_letivo_id,curso_id,classe_id,status,version)
 SELECT 'f8670000-0000-4000-8000-000000000050',escola_id,session_id,curso_id,classe_id,'published',1 FROM public.turmas WHERE id='f8670000-0000-4000-8000-000000000101';
INSERT INTO public.curso_matriz(id,escola_id,curso_curriculo_id,curso_id,classe_id,disciplina_id,ativo,carga_horaria_semanal,ordem)
 SELECT 'f8670000-0000-4000-8000-000000000051',escola_id,'f8670000-0000-4000-8000-000000000050',curso_id,classe_id,'f8670000-0000-4000-8000-000000000055',true,4,1 FROM public.turmas WHERE id='f8670000-0000-4000-8000-000000000101';
INSERT INTO public.horario_slots VALUES('f8670000-0000-4000-8000-000000000070','00000000-0000-4000-8000-000000000001',2,1,'08:00','09:00',false);
INSERT INTO public.horario_versoes(id,escola_id,turma_id,status,publicado_em) VALUES('f8670000-0000-4000-8000-000000000071','00000000-0000-4000-8000-000000000001','f8670000-0000-4000-8000-000000000101','arquivada',now());
INSERT INTO public.quadro_horarios VALUES('f8670000-0000-4000-8000-000000000072','00000000-0000-4000-8000-000000000001','f8670000-0000-4000-8000-000000000101','f8670000-0000-4000-8000-000000000071','f8670000-0000-4000-8000-000000000070','f8670000-0000-4000-8000-000000000055');
INSERT INTO public.frequencia_status_periodo(escola_id,turma_id,periodo_letivo_id,aluno_id,matricula_id,aulas_previstas,presencas,faltas,abaixo_minimo)
 VALUES('00000000-0000-4000-8000-000000000001','f8670000-0000-4000-8000-000000000101','f8670000-0000-4000-8000-000000000021','f8670000-0000-4000-8000-000000000060','f8670000-0000-4000-8000-000000000061',10,8,2,false);
