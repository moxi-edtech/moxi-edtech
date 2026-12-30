-- Empty disposable database only. Scope guard doubles do not certify server auth.
CREATE SCHEMA extensions; CREATE SCHEMA klasse_private; CREATE SCHEMA cc_security;
CREATE EXTENSION pg_trgm;
CREATE FUNCTION public.normalize_search_text(VARIADIC args text[]) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT lower(array_to_string(args,' '))$$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT current_setting('fixture.school',true)::uuid$$;
CREATE FUNCTION klasse_private.pedagogical_domain_restricted(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('fixture.restricted',true),'off')='on'$$;
CREATE FUNCTION klasse_private.assert_pedagogical_student_projection(uuid) RETURNS void LANGUAGE plpgsql AS $$BEGIN IF $1 IS DISTINCT FROM public.current_tenant_escola_id() THEN RAISE EXCEPTION 'fixture forbidden' USING ERRCODE='42501'; END IF; END$$;
CREATE FUNCTION klasse_private.assert_pedagogical_private_reader(uuid,text) RETURNS void LANGUAGE sql AS $$SELECT klasse_private.assert_pedagogical_student_projection($1)$$;
CREATE FUNCTION cc_security.allowed_aluno(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=public.current_tenant_escola_id() AND $2::text NOT LIKE '%0007'$$;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=public.current_tenant_escola_id()$$;
CREATE TABLE alunos(id uuid PRIMARY KEY,escola_id uuid,nome text,nome_completo text,numero_processo text,numero_processo_legado text,bi_numero text,status text,profile_id uuid,email text,responsavel text,responsavel_nome text,encarregado_nome text,telefone_responsavel text,responsavel_contato text,encarregado_telefone text,created_at timestamptz,updated_at timestamptz,deleted_at timestamptz,search_text text,secretaria_search_tsv tsvector);
CREATE TABLE profiles(user_id uuid PRIMARY KEY,email text,numero_processo_login text,bi_numero text);
CREATE TABLE matriculas(id uuid,escola_id uuid,aluno_id uuid,turma_id uuid,ano_letivo integer,session_id uuid,status text,data_matricula date,created_at timestamptz);
CREATE TABLE turmas(id uuid PRIMARY KEY,escola_id uuid,nome text,turma_codigo text,ano_letivo integer,session_id uuid,ano_letivo_id uuid,classe_id uuid,turno text);
CREATE TABLE anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer,ativo boolean,arquivado_em timestamptz);
CREATE TABLE candidaturas(id uuid,escola_id uuid,aluno_id uuid,nome_candidato text,dados_candidato jsonb,status text,created_at timestamptz,ano_letivo integer,secretaria_search_tsv tsvector);
SELECT set_config('fixture.school','10000000-0000-4000-8000-000000000001',false);
INSERT INTO alunos(id,escola_id,nome,nome_completo,numero_processo,numero_processo_legado,bi_numero,status,created_at,updated_at,deleted_at,search_text,secretaria_search_tsv)
SELECT ('10000000-0000-4000-8000-00000000'||lpad(k::text,4,'0'))::uuid,('10000000-0000-4000-8000-00000000000'||school)::uuid,n,n,num,sch,'bi'||k,'ativo',d::timestamptz,d::timestamptz,deleted,n||' '||num,to_tsvector('simple',n||' '||num)
FROM (VALUES (1,1,'Nome Oficial','9001','4001','2026-01-01',null::timestamptz),(2,1,'Colisão Interna','4001','4002','2026-01-02',null),(3,2,'Só Número Interno','4001',NULL,'2026-01-03',null),(4,1,'Sem Legado','9004',null,'2026-01-04',null),(5,1,'Arquivado','9005','4001','2026-01-05','2026-02-12'::timestamptz),(7,1,'Polo Restrito','9007','4008','2026-01-07',null)) v(k,school,n,num,sch,d,deleted);
INSERT INTO anos_letivos VALUES('20000000-0000-4000-8000-000000000001',public.current_tenant_escola_id(),2026,true,null);
INSERT INTO turmas VALUES('30000000-0000-4000-8000-000000000001',public.current_tenant_escola_id(),'Turma de teste','TESTE',2026,'20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',null,'T');
INSERT INTO matriculas SELECT gen_random_uuid(),escola_id,id,'30000000-0000-4000-8000-000000000001',2026,'20000000-0000-4000-8000-000000000001','ativo','2026-01-01',created_at FROM alunos WHERE escola_id=public.current_tenant_escola_id();

-- Second tenant mirrors a school which only uses the KLASSE-assigned number.
INSERT INTO anos_letivos VALUES('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002',2026,true,null);
INSERT INTO turmas VALUES('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','Turma sem legado','TESTE2',2026,'20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002',null,'T');
INSERT INTO matriculas SELECT gen_random_uuid(),escola_id,id,'30000000-0000-4000-8000-000000000002',2026,'20000000-0000-4000-8000-000000000002','ativo','2026-01-01',created_at FROM alunos WHERE escola_id='10000000-0000-4000-8000-000000000002';

CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT '50000000-0000-4000-8000-000000000001'::uuid$$;
CREATE FUNCTION public.has_access_to_escola_fast(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=public.current_tenant_escola_id()$$;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;
CREATE FUNCTION public.unaccent(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT $1$$;
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text,role text);
INSERT INTO public.escola_users VALUES(public.current_tenant_escola_id(),auth.uid(),'secretaria',null),('10000000-0000-4000-8000-000000000002',auth.uid(),'secretaria',null);
CREATE VIEW public.vw_search_alunos AS SELECT a.id,a.escola_id,'aluno'::text AS type,a.nome AS label,a.numero_processo AS highlight,a.search_text,coalesce(a.updated_at,a.created_at) AS updated_at,a.created_at FROM public.alunos a WHERE a.deleted_at IS NULL AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=a.escola_id AND m.aluno_id=a.id AND m.status='ativo');
CREATE VIEW public.vw_search_turmas AS SELECT * FROM public.vw_search_alunos WHERE false;
CREATE VIEW public.vw_search_matriculas AS SELECT * FROM public.vw_search_alunos WHERE false;
CREATE VIEW public.vw_search_candidaturas AS SELECT * FROM public.vw_search_alunos WHERE false;
CREATE VIEW public.vw_search_documentos AS SELECT * FROM public.vw_search_alunos WHERE false;
CREATE VIEW public.vw_search_mensalidades AS SELECT * FROM public.vw_search_alunos WHERE false;
CREATE VIEW public.vw_search_pagamentos AS SELECT * FROM public.vw_search_alunos WHERE false;
CREATE VIEW public.vw_search_recibos AS SELECT * FROM public.vw_search_alunos WHERE false;
CREATE VIEW public.vw_search_professores AS SELECT * FROM public.vw_search_alunos WHERE false;
CREATE VIEW public.vw_search_cursos AS SELECT * FROM public.vw_search_alunos WHERE false;
CREATE VIEW public.vw_search_classes AS SELECT * FROM public.vw_search_alunos WHERE false;
CREATE VIEW public.vw_search_usuarios AS SELECT * FROM public.vw_search_alunos WHERE false;
