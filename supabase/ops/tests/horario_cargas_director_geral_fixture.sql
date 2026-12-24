-- Isolated PG17 fixture only. Real predecessor, exact context from repository.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_private;
CREATE SCHEMA klasse_presence_private;
CREATE SCHEMA klasse_identity;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.actor',true),'')::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('fixture.live',true)='true' $$;
CREATE FUNCTION public.klasse_password_rotation_status() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('required',coalesce(current_setting('fixture.rotation',true)='true',false),'session_stale',false) $$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY,tenant_type text,status text);
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text,deleted_at timestamptz,current_escola_id uuid,escola_id uuid);
CREATE TABLE public.escola_users(id uuid PRIMARY KEY,escola_id uuid,user_id uuid,papel text,tenant_type text);
CREATE TABLE klasse_presence_private.school_staff_suspensions(school_id uuid,user_id uuid);
CREATE TABLE klasse_presence_private.institutional_staff_rollout(school_id uuid PRIMARY KEY,enabled boolean);
CREATE TABLE klasse_identity.membership_state(membership_id uuid,legacy_blocked boolean);
-- Fixture of legacy membership block (the canonical context reads the real state table).
CREATE FUNCTION klasse_identity.legacy_allowed(p_school uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT NOT EXISTS(SELECT 1 FROM klasse_identity.membership_state st
 JOIN public.escola_users eu ON eu.id=st.membership_id WHERE eu.escola_id=p_school AND eu.user_id=auth.uid() AND st.legacy_blocked)
$$;
CREATE FUNCTION public.user_has_role_in_school(p_school uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=p_school AND user_id=auth.uid() AND papel=ANY(p_roles))
$$;
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY,nome text,area text,carga_horaria_semana int);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,disciplina_id uuid,carga_horaria_semanal int,entra_no_horario boolean);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,curso_matriz_id uuid,carga_horaria_semanal int,entra_no_horario boolean);
CREATE OR REPLACE FUNCTION public.is_escola_admin(p_escola_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN EXISTS (
    SELECT 1
    FROM public.escola_users
    WHERE escola_id = p_escola_id
      AND user_id = auth.uid()
      AND papel IN ('admin', 'admin_escola')
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION public.has_access_to_escola_fast(p_escola_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$SELECT klasse_identity.legacy_allowed(p_escola_id) AND (
  select exists (
    select 1
    from public.escola_users eu
    where eu.escola_id = p_escola_id
      and eu.user_id = auth.uid()
    limit 1
  )
  or exists (
    select 1
    from public.profiles p
    where p.user_id = auth.uid()
      and (p.current_escola_id = p_escola_id or p.escola_id = p_escola_id)
    limit 1
  ))$function$
;
GRANT USAGE ON SCHEMA auth TO authenticated;
REVOKE ALL ON FUNCTION public.is_escola_admin(uuid),public.has_access_to_escola_fast(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.is_escola_admin(uuid),public.has_access_to_escola_fast(uuid) TO authenticated,service_role;

-- Identical predecessor, loaded only in a disposable database.
\ir ../../migrations/20261120121000_fix_horario_auto_configurar_cargas.sql
REVOKE ALL ON FUNCTION public.horario_auto_configurar_cargas(uuid,uuid,text,boolean) FROM PUBLIC,anon;
INSERT INTO public.escolas VALUES
 ('a1000000-0000-4000-8000-000000000001','k12','ativa'),
 ('a1000000-0000-4000-8000-000000000002','k12','ativa');
INSERT INTO klasse_presence_private.institutional_staff_rollout VALUES
 ('a1000000-0000-4000-8000-000000000001',true);
INSERT INTO public.profiles(user_id,role,escola_id)
SELECT 'a1000000-0000-4000-8000-000000000010','admin','a1000000-0000-4000-8000-000000000001';
INSERT INTO public.escola_users VALUES
 ('a1000000-0000-4000-8000-000000000011','a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000010','admin_financeiro','k12');
INSERT INTO public.turmas VALUES
 ('a1000000-0000-4000-8000-000000000021','a1000000-0000-4000-8000-000000000001'),
 ('a1000000-0000-4000-8000-000000000022','a1000000-0000-4000-8000-000000000002'),
 ('a1000000-0000-4000-8000-000000000023','a1000000-0000-4000-8000-000000000001');
INSERT INTO public.disciplinas_catalogo VALUES ('a1000000-0000-4000-8000-000000000030','História','humanas',3);
INSERT INTO public.curso_matriz VALUES
 ('a1000000-0000-4000-8000-000000000031','a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000030',4,true),
 ('a1000000-0000-4000-8000-000000000032','a1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000030',9,true);
INSERT INTO public.turma_disciplinas VALUES
 ('a1000000-0000-4000-8000-000000000041','a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000021','a1000000-0000-4000-8000-000000000031',NULL,true),
 ('a1000000-0000-4000-8000-000000000042','a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000021','a1000000-0000-4000-8000-000000000031',2,true),
 ('a1000000-0000-4000-8000-000000000043','a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000021','a1000000-0000-4000-8000-000000000031',NULL,false),
 ('a1000000-0000-4000-8000-000000000044','a1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000022','a1000000-0000-4000-8000-000000000032',NULL,true),
 ('a1000000-0000-4000-8000-000000000045','a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000023','a1000000-0000-4000-8000-000000000031',NULL,true),
 ('a1000000-0000-4000-8000-000000000046','a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000021','a1000000-0000-4000-8000-000000000032',NULL,true);
