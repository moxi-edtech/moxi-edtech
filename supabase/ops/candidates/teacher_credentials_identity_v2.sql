-- Incremental candidate only. Never replay the original password assignment installation.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_auth_security.finish_admin_password_assignment()')) IS DISTINCT FROM 'cd17929a7c4d86acc930612aa398e462'
 OR to_regprocedure('public.klasse_teacher_credentials_target_v1(uuid,uuid)') IS NOT NULL
 THEN RAISE EXCEPTION 'TEACHER_CREDENTIALS_BASELINE_DRIFT'; END IF;
END $preflight$;

-- Service-only read; no new SECURITY DEFINER, no mutation of profile or role.
-- The legacy Auth profile role "encarregado" is accepted only for an
-- independently established teacher without evidence of a shared identity.
CREATE FUNCTION public.klasse_teacher_credentials_target_v1(p_school uuid,p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $body$
SELECT EXISTS (
 SELECT 1 FROM public.profiles p
 JOIN public.escolas s ON s.id=p_school AND s.tenant_type='k12' AND s.status='ativa'
 WHERE p.user_id=p_user AND p.deleted_at IS NULL AND p.escola_id=p_school
 AND p.role::text IN ('professor','encarregado')
 AND coalesce(p.global_role,'guest') IN ('','guest')
 AND EXISTS (SELECT 1 FROM public.teachers t WHERE t.profile_id=p_user AND t.escola_id=p_school)
 AND (SELECT count(*) FROM public.escola_users m WHERE m.user_id=p_user)=1
 AND EXISTS (SELECT 1 FROM public.escola_users m WHERE m.user_id=p_user AND m.escola_id=p_school AND m.tenant_type='k12' AND m.papel='professor')
 AND NOT EXISTS (SELECT 1 FROM public.teachers t WHERE t.profile_id=p_user AND t.escola_id IS DISTINCT FROM p_school)
 AND NOT EXISTS (SELECT 1 FROM public.professores t WHERE t.profile_id=p_user AND t.escola_id IS DISTINCT FROM p_school)
 AND NOT EXISTS (SELECT 1 FROM public.escola_usuarios m WHERE m.user_id=p_user AND (m.escola_id IS DISTINCT FROM p_school OR m.papel IS DISTINCT FROM 'professor'))
 AND NOT EXISTS (SELECT 1 FROM public.escola_administradores m WHERE m.user_id=p_user)
 AND NOT EXISTS (SELECT 1 FROM public.escola_user_polos m WHERE m.user_id=p_user)
 AND NOT EXISTS (SELECT 1 FROM public.fiscal_empresa_users m WHERE m.user_id=p_user)
 AND NOT EXISTS (SELECT 1 FROM public.alunos a WHERE a.profile_id=p_user OR a.usuario_auth_id=p_user)
 AND (
   p.role::text='professor' OR (
     EXISTS (SELECT 1 FROM public.professores t WHERE t.profile_id=p_user AND t.escola_id=p_school)
     AND NOT EXISTS (SELECT 1 FROM public.encarregados g WHERE
       nullif(lower(trim(g.email)),'') IN (nullif(lower(trim(p.email)),''),nullif(lower(trim(p.email_auth)),''),nullif(lower(trim(p.email_real)),''))
       OR nullif(regexp_replace(g.telefone,'[^0-9]','','g'),'')=nullif(regexp_replace(p.telefone,'[^0-9]','','g'),'')
       OR nullif(upper(trim(g.bi_numero)),'')=nullif(upper(trim(p.bi_numero)),''))
     AND NOT EXISTS (SELECT 1 FROM public.alunos a WHERE
       nullif(lower(trim(a.encarregado_email)),'') IN (nullif(lower(trim(p.email)),''),nullif(lower(trim(p.email_auth)),''),nullif(lower(trim(p.email_real)),''))
       OR nullif(regexp_replace(a.encarregado_telefone,'[^0-9]','','g'),'')=nullif(regexp_replace(p.telefone,'[^0-9]','','g'),''))
   )
 )
);
$body$;
REVOKE ALL ON FUNCTION public.klasse_teacher_credentials_target_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_teacher_credentials_target_v1(uuid,uuid) TO service_role;

create or replace function klasse_auth_security.finish_admin_password_assignment()
returns trigger language plpgsql security definer set search_path = pg_catalog
as $$
declare
  generation uuid := (new.raw_app_meta_data->>'password_admin_assignment_id')::uuid;
  actor uuid := (new.raw_app_meta_data->>'password_admin_assignment_actor')::uuid;
  school uuid := (new.raw_app_meta_data->>'password_admin_assignment_school')::uuid;
  required boolean;
  assignment_scope text := coalesce(new.raw_app_meta_data->>'password_admin_assignment_scope','global');
begin
  if generation is null or actor is null or school is null or actor=new.id
     or jsonb_typeof(new.raw_app_meta_data->'password_admin_assignment_required') is distinct from 'boolean' then
    raise exception 'ADMIN_PASSWORD_ASSIGNMENT_INVALID' using errcode='42501';
  end if;
  required := (new.raw_app_meta_data->>'password_admin_assignment_required')::boolean;
  -- Recheck the actor and target in the Auth transaction; no tenant or role mutation.
  if assignment_scope = 'global' then
    perform 1 from public.profiles p where p.user_id=actor and p.deleted_at is null
      and p.role::text in ('super_admin','global_admin') for share;
    if not found then raise exception 'ADMIN_PASSWORD_ASSIGNMENT_FORBIDDEN' using errcode='42501'; end if;
  elsif assignment_scope = 'teacher' then
    -- A school operator can only issue a mandatory temporary password for an
    -- exclusive teacher identity. No optional rotation or global authority.
    if not required then raise exception 'TEACHER_PASSWORD_ROTATION_REQUIRED' using errcode='42501'; end if;
    perform 1 from public.profiles p where p.user_id=actor and p.deleted_at is null for share;
    if not found then raise exception 'TEACHER_PASSWORD_ACTOR_INVALID' using errcode='42501'; end if;
    perform 1 from public.escolas e where e.id=school and e.tenant_type='k12' for share;
    if not found then raise exception 'TEACHER_PASSWORD_SCHOOL_INVALID' using errcode='42501'; end if;
    perform 1 from public.escola_users e where e.user_id=actor and e.escola_id=school
      and e.tenant_type='k12' and lower(trim(coalesce(e.papel,e.role))) in
      ('admin','admin_escola','staff_admin','staff','administrador','gestor','admin_financeiro','admin_secretaria','admin_secretario') for share;
    if not found then raise exception 'TEACHER_PASSWORD_ACTOR_FORBIDDEN' using errcode='42501'; end if;
    perform 1 from public.profiles p where p.user_id=new.id and p.deleted_at is null
      and p.role::text in ('professor','encarregado') and p.escola_id=school
      and coalesce(p.global_role,'guest') in ('','guest') for update;
    if not found then raise exception 'TEACHER_PASSWORD_TARGET_INVALID' using errcode='42501'; end if;
    perform 1 from public.teachers t where t.escola_id=school and t.profile_id=new.id for share;
    if not found then raise exception 'TEACHER_PASSWORD_RECORD_INVALID' using errcode='42501'; end if;
    perform 1 from public.escola_users e where e.user_id=new.id and e.escola_id=school
      and e.tenant_type='k12' and e.papel='professor' for share;
    if not found or exists(select 1 from public.escola_users e where e.user_id=new.id
       and (e.escola_id is distinct from school or e.tenant_type is distinct from 'k12' or e.papel is distinct from 'professor'))
       or new.email_confirmed_at is null or coalesce(new.banned_until>clock_timestamp(),false)
       or coalesce(new.raw_app_meta_data->>'role','professor') not in ('professor','encarregado')
       or coalesce(new.raw_app_meta_data->>'global_role','guest') not in ('','guest')
       or not public.klasse_teacher_credentials_target_v1(school,new.id)
       or exists(select 1 from klasse_presence_private.school_staff_suspensions s where s.user_id=new.id) then
      raise exception 'TEACHER_PASSWORD_TARGET_NOT_EXCLUSIVE' using errcode='42501';
    end if;
  else
    raise exception 'ADMIN_PASSWORD_ASSIGNMENT_SCOPE_INVALID' using errcode='42501';
  end if;
  perform 1 from public.profiles p where p.user_id=new.id and p.deleted_at is null
    and p.role::text not in ('super_admin','global_admin','superadmin')
    and coalesce(p.global_role,'guest') in ('','guest') for share;
  if not found then raise exception 'ADMIN_PASSWORD_ASSIGNMENT_TARGET_INVALID' using errcode='42501'; end if;
  perform 1 from public.escola_users e where e.user_id=new.id and e.escola_id=school for share;
  if not found then raise exception 'ADMIN_PASSWORD_ASSIGNMENT_MEMBERSHIP_INVALID' using errcode='42501'; end if;
  delete from klasse_auth_security.admin_password_write_evidence
    where user_id=new.id and write_tx=pg_current_xact_id();
  if not found then raise exception 'ADMIN_PASSWORD_ASSIGNMENT_PASSWORD_WRITE_REQUIRED' using errcode='40001'; end if;
  -- A new generation is authoritative for both policy choices; no old generation is edited.
  insert into klasse_auth_security.password_rotations(user_id,generation,completed_at,password_write_tx)
    values(new.id,generation,case when required then null else clock_timestamp() end,pg_current_xact_id());
  delete from auth.sessions where user_id=new.id;
  delete from auth.one_time_tokens where user_id=new.id and token_type::text in ('recovery_token','reauthentication_token');
  return new;
end $$;

REVOKE ALL ON FUNCTION klasse_auth_security.finish_admin_password_assignment() FROM PUBLIC,anon,authenticated;

-- Auth may update its row in several statements in one transaction. Resolve
-- the final state in a deferred constraint trigger; the first queued event
-- retains the actual pre-write email, whether metadata or email came first.
-- All school-managed email changes and their profile mirrors commit together.
CREATE TABLE klasse_auth_security.teacher_email_receipts (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 generation uuid NOT NULL,
 write_tx xid8 NOT NULL,
 actor_id uuid NOT NULL,
 school_id uuid NOT NULL,
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE klasse_auth_security.teacher_email_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON klasse_auth_security.teacher_email_receipts FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_auth_security.finish_teacher_email_assignment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $email$
DECLARE
 u auth.users%ROWTYPE;
 p public.profiles%ROWTYPE;
 gen uuid;
 actor uuid;
 school uuid;
 expected text;
 desired text;
BEGIN
 SELECT * INTO STRICT u FROM auth.users WHERE id=NEW.id;
 IF (OLD.raw_app_meta_data->>'teacher_email_generation') IS NOT DISTINCT FROM
    (u.raw_app_meta_data->>'teacher_email_generation') THEN RETURN NEW; END IF;
 gen := (u.raw_app_meta_data->>'teacher_email_generation')::uuid;
 actor := (u.raw_app_meta_data->>'teacher_email_actor')::uuid;
 school := (u.raw_app_meta_data->>'teacher_email_school')::uuid;
 -- A second queued event from the same GoTrue transaction is harmless.
 IF gen IS NULL OR actor IS NULL OR school IS NULL OR actor=NEW.id THEN
   RAISE EXCEPTION 'EMAIL_ASSIGNMENT_INVALID' USING ERRCODE='42501';
 END IF;
 IF EXISTS (SELECT 1 FROM klasse_auth_security.teacher_email_receipts r
   WHERE r.user_id=NEW.id AND r.generation=gen AND r.write_tx=pg_current_xact_id()) THEN RETURN NEW; END IF;
 IF EXISTS (SELECT 1 FROM klasse_auth_security.teacher_email_receipts r
   WHERE r.user_id=NEW.id AND r.generation=gen) THEN
   RAISE EXCEPTION 'EMAIL_GENERATION_REUSED' USING ERRCODE='42501';
 END IF;
 expected := lower(trim(OLD.email));
 desired := lower(trim(u.email));
 IF nullif(expected,'') IS NULL OR nullif(desired,'') IS NULL
    OR expected=desired OR desired !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    OR length(desired)>254 THEN
   RAISE EXCEPTION 'EMAIL_ASSIGNMENT_INVALID' USING ERRCODE='42501';
 END IF;
 IF encode(sha256(convert_to(expected,'UTF8')),'hex') IS DISTINCT FROM (u.raw_app_meta_data->>'teacher_email_expected_hash')
    OR encode(sha256(convert_to(desired,'UTF8')),'hex') IS DISTINCT FROM (u.raw_app_meta_data->>'teacher_email_desired_hash') THEN
   RAISE EXCEPTION 'EMAIL_STALE' USING ERRCODE='40001';
 END IF;
 PERFORM 1 FROM public.profiles a WHERE a.user_id=actor AND a.deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'EMAIL_ACTOR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.escolas s WHERE s.id=school AND s.tenant_type='k12' AND s.status='ativa' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'EMAIL_ACTOR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.escola_users m WHERE m.escola_id=school AND m.user_id=actor
   AND m.tenant_type='k12' AND m.papel IN
     ('admin','admin_escola','admin_secretaria','admin_secretario','admin_financeiro','diretor','staff_admin','secretaria','secretaria_financeiro')
   FOR SHARE;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions x WHERE x.user_id IN (actor,NEW.id)) THEN
   RAISE EXCEPTION 'EMAIL_ACTOR_OR_TARGET_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 SELECT * INTO p FROM public.profiles WHERE user_id=NEW.id FOR UPDATE;
 IF NOT FOUND OR lower(trim(p.email)) IS DISTINCT FROM expected
    OR lower(trim(coalesce(p.email_auth,p.email))) IS DISTINCT FROM expected THEN
   RAISE EXCEPTION 'EMAIL_STALE' USING ERRCODE='40001';
 END IF;
 PERFORM 1 FROM public.escola_users m WHERE m.user_id=NEW.id FOR SHARE;
 PERFORM 1 FROM public.teachers t WHERE t.profile_id=NEW.id FOR SHARE;
 PERFORM 1 FROM public.professores t WHERE t.profile_id=NEW.id FOR SHARE;
 IF NOT public.klasse_teacher_credentials_target_v1(school,NEW.id)
    OR u.deleted_at IS NOT NULL OR u.email_confirmed_at IS NULL
    OR coalesce(u.banned_until>clock_timestamp(),false)
    OR coalesce(u.raw_app_meta_data->>'role','professor') NOT IN ('professor','encarregado')
    OR coalesce(u.raw_app_meta_data->>'global_role','guest') NOT IN ('','guest') THEN
   RAISE EXCEPTION 'EMAIL_SHARED_IDENTITY' USING ERRCODE='42501';
 END IF;
 -- A new login email must not acquire another person's guardian access.
 -- Auth and profiles retain their native uniqueness constraints.
 PERFORM pg_advisory_xact_lock(hashtextextended('klasse:teacher-email:'||desired,0));
 IF EXISTS(SELECT 1 FROM public.profiles x WHERE x.user_id<>NEW.id AND desired IN
      (lower(trim(x.email)),lower(trim(x.email_auth)),lower(trim(x.email_real))))
    OR EXISTS(SELECT 1 FROM public.encarregados x WHERE lower(trim(x.email))=desired)
    OR EXISTS(SELECT 1 FROM public.alunos x WHERE lower(trim(x.encarregado_email))=desired) THEN
   RAISE EXCEPTION 'EMAIL_IN_USE' USING ERRCODE='23505';
 END IF;
 UPDATE public.profiles SET email=desired,
    email_auth=CASE WHEN lower(trim(email_auth))=expected THEN desired ELSE email_auth END,
    email_real=CASE WHEN lower(trim(email_real))=expected THEN desired ELSE email_real END
 WHERE user_id=NEW.id AND lower(trim(email))=expected;
 IF NOT FOUND THEN RAISE EXCEPTION 'EMAIL_STALE' USING ERRCODE='40001'; END IF;
 INSERT INTO klasse_auth_security.teacher_email_receipts(user_id,generation,write_tx,actor_id,school_id)
 VALUES(NEW.id,gen,pg_current_xact_id(),actor,school)
 ON CONFLICT(user_id) DO UPDATE SET generation=EXCLUDED.generation,write_tx=EXCLUDED.write_tx,
    actor_id=EXCLUDED.actor_id,school_id=EXCLUDED.school_id,confirmed_at=clock_timestamp();
 -- Old JWTs can carry the previous email and guardian context.
 DELETE FROM auth.sessions WHERE user_id=NEW.id;
 DELETE FROM auth.one_time_tokens WHERE user_id=NEW.id AND token_type::text IN ('recovery_token','reauthentication_token');
 RETURN NEW;
END $email$;
REVOKE ALL ON FUNCTION klasse_auth_security.finish_teacher_email_assignment() FROM PUBLIC,anon,authenticated,service_role;
CREATE CONSTRAINT TRIGGER klasse_teacher_email_assignment_finish
 AFTER UPDATE ON auth.users DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
 WHEN (OLD.email IS DISTINCT FROM NEW.email OR
       (OLD.raw_app_meta_data->>'teacher_email_generation') IS DISTINCT FROM (NEW.raw_app_meta_data->>'teacher_email_generation'))
 EXECUTE FUNCTION klasse_auth_security.finish_teacher_email_assignment();

-- Receipt is boolean only, and callable solely by the trusted server.
CREATE FUNCTION public.klasse_teacher_email_receipt_v1(p_user uuid,p_generation uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $receipt$
 SELECT CASE WHEN p_generation IS NULL THEN EXISTS(
   SELECT 1 FROM pg_trigger WHERE tgrelid='auth.users'::regclass
    AND tgname='klasse_teacher_email_assignment_finish' AND tgenabled IN ('O','A')
 ) ELSE EXISTS(SELECT 1 FROM klasse_auth_security.teacher_email_receipts r
    WHERE r.user_id=p_user AND r.generation=p_generation) END;
$receipt$;
REVOKE ALL ON FUNCTION public.klasse_teacher_email_receipt_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_teacher_email_receipt_v1(uuid,uuid) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
