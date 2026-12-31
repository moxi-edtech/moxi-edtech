-- Run after the QR disposable fixture and public proof candidate.
CREATE SCHEMA auth;
CREATE SCHEMA IF NOT EXISTS internal;
ALTER TABLE public.periodos_letivos ADD COLUMN tipo text DEFAULT 'TRIMESTRE';
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('qa.uid',true),'')::uuid$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('qa.role',true),'')$$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('qa.school',true),'')::uuid$$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('qa.live',true)='yes',false)$$;
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid,usuario_auth_id uuid);
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,aluno_id uuid,escola_id uuid,turma_id uuid,session_id uuid,status text,ativo boolean);
ALTER TABLE public.alunos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escola_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matriculas ENABLE ROW LEVEL SECURITY;
INSERT INTO public.alunos VALUES
 ('10000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000001',NULL),
 ('10000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111',NULL,'20000000-0000-4000-8000-000000000002'),
 ('10000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000003',NULL),
 ('10000000-0000-4000-8000-000000000004','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','20000000-0000-4000-8000-000000000004',NULL),
 ('10000000-0000-4000-8000-000000000005','11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000005',NULL);
INSERT INTO public.escola_users SELECT escola_id,coalesce(profile_id,usuario_auth_id),
 CASE WHEN id='10000000-0000-4000-8000-000000000005' THEN 'encarregado' ELSE 'aluno' END FROM public.alunos;
INSERT INTO public.turmas VALUES ('22222222-2222-4222-8222-222222222223','11111111-1111-4111-8111-111111111111','77777777-7777-4777-8777-777777777777','Outra turma');
INSERT INTO public.matriculas VALUES
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','77777777-7777-4777-8777-777777777777','ativo',true),
 ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','77777777-7777-4777-8777-777777777777','ativo',true),
 ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222223','77777777-7777-4777-8777-777777777777','ativo',true);
-- Exact direct/batch COMMON reservation shape used by candidate.
INSERT INTO public.balcao_academic_operacoes
 SELECT gen_random_uuid(),'99999999-9999-4999-8999-999999999999','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',escola_id,'preparar_publicacao',
 jsonb_build_object('tipo','trimestral','periodo_id',periodo_letivo_id),
 jsonb_build_object('id',id,'status','PROCESSING','token','55555555-5555-4555-8555-555555555555','pdf_path',pdf_path)
 FROM public.pautas_oficiais;
-- Existing payment gate fixture is deliberately negative and never changed by
-- the new candidate. There is no payment/grant for either student.
CREATE FUNCTION public.aluno_boletim_pago(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;
CREATE FUNCTION public.qa_aluno_roster() RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT '[{"aluno_id":"10000000-0000-4000-8000-000000000001","disciplinas":[{"nome":"Matemática","componentes":[{"codigo":"MAC","valor":0},{"codigo":"NPT","valor":14},{"codigo":"MT","valor":7}]}]},
 {"aluno_id":"10000000-0000-4000-8000-000000000002","disciplinas":[{"nome":"Física","componentes":[{"codigo":"MAC","valor":12},{"codigo":"NPP","valor":13},{"codigo":"NPT","valor":14},{"codigo":"MT","valor":13}]}]}]'::jsonb
$$;
CREATE FUNCTION public.qa_aluno_proof(token text DEFAULT '55555555-5555-4555-8555-555555555555') RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT encode(sha256(convert_to('klasse:pauta-verificacao:v1:oficial:66666666-6666-4666-8666-666666666666:'||token,'UTF8')),'hex')
$$;
