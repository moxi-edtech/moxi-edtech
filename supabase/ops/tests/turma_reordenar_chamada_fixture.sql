-- Minimal disposable PG17 schema. No production data or historical replay.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE SCHEMA cc_security;
CREATE SCHEMA klasse_private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
 $$ SELECT '10000000-0000-4000-8000-000000000001'::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS
 $$ SELECT current_setting('fixture.live',true)='true' $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS
 $$ SELECT '10000000-0000-4000-8000-000000000002'::uuid $$;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS
 $$ SELECT current_setting('fixture.scope',true)='true' $$;
CREATE FUNCTION klasse_private.pedagogical_class_edit_allowed(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS
 $$ SELECT current_setting('fixture.role',true)='diretor_pedagogico' $$;
CREATE FUNCTION public.klasse_institutional_membership_authority(uuid) RETURNS jsonb LANGUAGE sql STABLE AS
 $$ SELECT jsonb_build_object('membership_role',current_setting('fixture.role',true)) $$;
CREATE FUNCTION public.normalize_search_text(VARIADIC text[]) RETURNS text LANGUAGE sql IMMUTABLE AS
 $$ SELECT lower(translate(array_to_string($1,' '),'ÁÉÍÓÚâáéíóú','AEIOUaaeiou')) $$;
CREATE FUNCTION public.canonicalize_matricula_status_text(text) RETURNS text LANGUAGE sql IMMUTABLE AS
 $$ SELECT CASE WHEN $1 IN ('active','ativa') THEN 'ativo' ELSE $1 END $$;
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,session_id uuid,ano_letivo_id uuid,ano_letivo int,status_validacao text,status_fecho text);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano int,ativo bool,arquivado_em timestamptz);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid,nome text);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,session_id uuid,aluno_id uuid,numero_chamada int,ativo bool,status text,updated_at timestamptz);
CREATE TABLE public.notas(matricula_id uuid PRIMARY KEY, valor int);
CREATE TABLE public.audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id uuid,portal text,details jsonb);
CREATE FUNCTION public.renumerar_matriculas_turma(uuid) RETURNS integer LANGUAGE sql AS $$ SELECT 0 $$;
GRANT EXECUTE ON FUNCTION public.renumerar_matriculas_turma(uuid) TO authenticated;
INSERT INTO public.anos_letivos VALUES('10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002',2026,true,null);
INSERT INTO public.turmas VALUES('10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003',2026,'ativo','ABERTO');
INSERT INTO public.alunos SELECT ('20000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'10000000-0000-4000-8000-000000000002', 'Aluno '||lpad(i::text,2,'0') FROM generate_series(1,57)i;
INSERT INTO public.matriculas SELECT ('30000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,
 '10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000003',
 ('20000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,CASE WHEN i=57 THEN 99 ELSE 57-i END,i<>57,CASE WHEN i=57 THEN 'desistente' ELSE 'ativo' END,null
 FROM generate_series(1,57)i;
INSERT INTO public.notas SELECT id,17 FROM public.matriculas WHERE numero_chamada=56;
