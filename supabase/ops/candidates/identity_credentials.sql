-- Candidate only. Install after Identity Admin in a disposable environment.
BEGIN;
SET LOCAL lock_timeout='5s';
-- A read-only IAM opt-in must never silently enable credential mutation.
ALTER TABLE klasse_identity.domain_transition DROP CONSTRAINT domain_transition_mode_check;
ALTER TABLE klasse_identity.domain_transition ADD CONSTRAINT domain_transition_mode_check CHECK(
 (domain='identity_admin' AND mode IN ('legacy','read_only')) OR
 (domain='identity_credentials' AND mode IN ('legacy','controlled')) OR
 (domain NOT IN ('identity_admin','identity_credentials') AND mode IN ('legacy','shadow')));


-- Contact numbers need not be unique. A login identifier must resolve to
-- exactly one active profile, across ALL writers, including legacy imports.
CREATE FUNCTION klasse_identity.phone_key(p_value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT CASE
  WHEN p_value !~ '^[+0-9(). -]{1,40}$' THEN NULL
  WHEN d ~ '^9[0-9]{8}$' THEN '244'||d
  WHEN d ~ '^002449[0-9]{8}$' THEN substr(d,3)
  WHEN d ~ '^2449[0-9]{8}$' THEN d
  WHEN d ~ '^[0-9]{5,15}$' THEN d
  ELSE NULL END
 FROM (SELECT regexp_replace(p_value,'[^0-9]','','g') d) x
$$;
REVOKE ALL ON FUNCTION klasse_identity.phone_key(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_identity.phone_key(text) TO anon,authenticated,service_role;
CREATE INDEX identity_phone_lookup ON public.profiles (klasse_identity.phone_key(telefone)) WHERE deleted_at IS NULL;
CREATE INDEX identity_numeric_process_lookup ON public.profiles (numero_processo_login) WHERE deleted_at IS NULL;

-- Service-only login adapter. Auth email is authoritative, never a stale
-- profile alias. Count ambiguous identifiers BEFORE filtering Auth status.
CREATE FUNCTION klasse_identity.resolve_numeric_login(p_identifier text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE k text; matched uuid[]; address text;
BEGIN
 k:=klasse_identity.phone_key(p_identifier);
 IF k IS NULL AND p_identifier !~ '^[0-9]{5,64}$' THEN RETURN jsonb_build_object('state','none','email',NULL); END IF;
 SELECT array_agg(x.user_id) INTO matched FROM (
   SELECT p.user_id FROM public.profiles p WHERE p.deleted_at IS NULL AND (
    klasse_identity.phone_key(p.telefone)=k OR
    (p_identifier ~ '^[0-9]{5,}$' AND p.numero_processo_login=p_identifier))
   LIMIT 2
 ) x;
 IF coalesce(cardinality(matched),0)=0 THEN RETURN jsonb_build_object('state','none','email',NULL); END IF;
 IF cardinality(matched)>1 THEN RETURN jsonb_build_object('state','ambiguous','email',NULL); END IF;
 SELECT lower(u.email) INTO address FROM auth.users u WHERE u.id=matched[1] AND u.deleted_at IS NULL AND
  (u.banned_until IS NULL OR u.banned_until<=statement_timestamp());
 RETURN jsonb_build_object('state',CASE WHEN address IS NULL THEN 'unavailable' ELSE 'resolved' END,'email',address);
END $$;
CREATE FUNCTION public.klasse_identity_resolve_numeric_login(p_identifier text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_identity.resolve_numeric_login(p_identifier)
$$;
GRANT USAGE ON SCHEMA klasse_identity TO service_role;
REVOKE ALL ON FUNCTION klasse_identity.resolve_numeric_login(text),public.klasse_identity_resolve_numeric_login(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_identity.resolve_numeric_login(text),public.klasse_identity_resolve_numeric_login(text) TO service_role;

-- Scope to managed, opted-in K12 identities, excluding mixed Formation.
-- No changes to GoTrue tables other than a transactional mirror trigger.
CREATE FUNCTION klasse_identity.email_mirror_enabled(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(
  SELECT 1 FROM public.escola_users m JOIN public.escolas e ON e.id=m.escola_id
  JOIN klasse_identity.membership_state st ON st.membership_id=m.id
  JOIN klasse_identity.domain_transition dt ON dt.school_id=m.escola_id AND dt.domain='identity_credentials' AND dt.mode='controlled'
  WHERE m.user_id=p_user AND m.tenant_type='k12' AND e.tenant_type='k12' AND e.status='ativa')
 AND NOT EXISTS(SELECT 1 FROM public.escola_users m JOIN public.escolas e ON e.id=m.escola_id WHERE m.user_id=p_user AND e.tenant_type<>'k12')
 AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_user AND p.deleted_at IS NULL
  AND p.role::text NOT IN ('aluno','encarregado','formacao_admin','formacao_secretaria','formacao_financeiro','formador','formando'))
$$;
CREATE FUNCTION public.klasse_identity_email_mirror_enabled(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_identity.email_mirror_enabled(p_user)
$$;
REVOKE ALL ON FUNCTION public.klasse_identity_email_mirror_enabled(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_email_mirror_enabled(uuid),klasse_identity.email_mirror_enabled(uuid) TO service_role;
-- Temporary operation fence, not a directory or credential store. Only
-- fingerprints, target, operator and expiry; never a password or token.
CREATE TABLE klasse_identity.email_change_leases (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 operation_id uuid NOT NULL UNIQUE,
 actor_id uuid NOT NULL,
 expected_hash bytea NOT NULL,
 proposed_hash bytea NOT NULL,
 expires_at timestamptz NOT NULL
);
REVOKE ALL ON klasse_identity.email_change_leases FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE klasse_identity.email_change_leases ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION klasse_identity.email_fingerprint(p_email text) RETURNS bytea
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT pg_catalog.sha256(pg_catalog.convert_to(lower(btrim(p_email)),'UTF8'))
$$;
REVOKE ALL ON FUNCTION klasse_identity.email_fingerprint(text) FROM PUBLIC,anon,authenticated,service_role;

-- The Auth user row is always locked before the lease. The GoTrue update
-- follows the same lock order, and consumes the exact lease atomically.
CREATE FUNCTION klasse_identity.reserve_email_change(p_user uuid,p_actor uuid,p_expected text,p_new text,p_operation uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE current_address text; reserved uuid;
BEGIN
 IF p_user IS NULL OR p_actor IS NULL OR p_operation IS NULL OR p_expected IS NULL OR p_new IS NULL
    OR length(p_new)>254 OR lower(btrim(p_new)) !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    OR p_user=p_actor OR NOT klasse_identity.email_mirror_enabled(p_user) THEN
  RAISE EXCEPTION 'IDENTITY_EMAIL_OPERATION_DENIED' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_actor AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
 AND NOT EXISTS(SELECT 1 FROM public.escola_users actor JOIN public.escola_users target ON target.escola_id=actor.escola_id
   JOIN public.escolas e ON e.id=actor.escola_id AND e.tenant_type='k12' AND e.status='ativa'
   WHERE actor.user_id=p_actor AND target.user_id=p_user AND actor.tenant_type='k12' AND target.tenant_type='k12'
   AND target.papel='professor'
   AND actor.papel IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','diretor','secretaria','secretaria_financeiro')
   AND NOT EXISTS(SELECT 1 FROM public.escola_users other WHERE other.user_id=p_user AND other.escola_id<>target.escola_id)
   AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions susp WHERE susp.user_id=p_actor AND susp.school_id=actor.escola_id)
   AND NOT EXISTS(SELECT 1 FROM klasse_identity.membership_state st WHERE st.membership_id=actor.id AND (st.state<>'active' OR st.legacy_blocked))
   AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_actor AND p.deleted_at IS NULL)) THEN
  RAISE EXCEPTION 'IDENTITY_EMAIL_OPERATION_DENIED' USING ERRCODE='42501';
 END IF;
 SELECT lower(u.email) INTO current_address FROM auth.users u WHERE u.id=p_user AND u.deleted_at IS NULL FOR UPDATE;
 IF current_address IS DISTINCT FROM lower(btrim(p_expected)) OR current_address=lower(btrim(p_new)) THEN
  RAISE EXCEPTION 'IDENTITY_EMAIL_STALE' USING ERRCODE='40001';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_user AND p.deleted_at IS NULL AND lower(p.email)=current_address
    AND (p.email_auth IS NULL OR lower(p.email_auth)=current_address)) THEN
  RAISE EXCEPTION 'IDENTITY_EMAIL_RECONCILIATION_REQUIRED' USING ERRCODE='23514';
 END IF;
 INSERT INTO klasse_identity.email_change_leases AS lease(user_id,operation_id,actor_id,expected_hash,proposed_hash,expires_at)
 VALUES(p_user,p_operation,p_actor,klasse_identity.email_fingerprint(p_expected),klasse_identity.email_fingerprint(p_new),clock_timestamp()+interval '90 seconds')
 ON CONFLICT(user_id) DO UPDATE SET operation_id=excluded.operation_id,actor_id=excluded.actor_id,
 expected_hash=excluded.expected_hash,proposed_hash=excluded.proposed_hash,expires_at=excluded.expires_at
 WHERE lease.expires_at<=clock_timestamp()
 RETURNING operation_id INTO reserved;
 IF reserved IS DISTINCT FROM p_operation THEN RAISE EXCEPTION 'IDENTITY_EMAIL_BUSY' USING ERRCODE='40001'; END IF;
 RETURN true;
END $$;
CREATE FUNCTION public.klasse_identity_reserve_email_change(p_user uuid,p_actor uuid,p_expected text,p_new text,p_operation uuid)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_identity.reserve_email_change(p_user,p_actor,p_expected,p_new,p_operation)
$$;
REVOKE ALL ON FUNCTION klasse_identity.reserve_email_change(uuid,uuid,text,text,uuid),public.klasse_identity_reserve_email_change(uuid,uuid,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_identity.reserve_email_change(uuid,uuid,text,text,uuid),public.klasse_identity_reserve_email_change(uuid,uuid,text,text,uuid) TO service_role;

CREATE FUNCTION klasse_identity.mirror_auth_email() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior record; lease klasse_identity.email_change_leases%ROWTYPE;
BEGIN
 IF NEW.email IS NOT DISTINCT FROM OLD.email OR NOT klasse_identity.email_mirror_enabled(NEW.id) THEN RETURN NEW; END IF;
 SELECT * INTO lease FROM klasse_identity.email_change_leases l WHERE l.user_id=NEW.id FOR UPDATE;
 IF NOT FOUND OR lease.expires_at<=clock_timestamp() OR
   lease.expected_hash IS DISTINCT FROM klasse_identity.email_fingerprint(OLD.email) OR
   lease.proposed_hash IS DISTINCT FROM klasse_identity.email_fingerprint(NEW.email) THEN
  RAISE EXCEPTION 'IDENTITY_EMAIL_LEASE_REQUIRED' USING ERRCODE='23514';
 END IF;
 IF NEW.email IS NULL OR OLD.email IS NULL THEN RAISE EXCEPTION 'IDENTITY_EMAIL_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
 SELECT p.email,p.email_auth,p.email_real INTO prior FROM public.profiles p WHERE p.user_id=NEW.id FOR UPDATE;
 IF NOT FOUND OR lower(prior.email) IS DISTINCT FROM lower(OLD.email)
   OR (prior.email_auth IS NOT NULL AND lower(prior.email_auth) IS DISTINCT FROM lower(OLD.email)) THEN
   RAISE EXCEPTION 'IDENTITY_EMAIL_RECONCILIATION_REQUIRED' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id<>NEW.id AND
   (lower(p.email)=lower(NEW.email) OR lower(p.email_auth)=lower(NEW.email))) THEN
   RAISE EXCEPTION 'IDENTITY_EMAIL_CONFLICT' USING ERRCODE='23505';
 END IF;
 -- No compensation HTTP request. An error in the existing profile writer
 -- aborts the original GoTrue transaction, including the Auth email change.
 UPDATE public.profiles SET email=lower(NEW.email),email_auth=lower(NEW.email),
  email_real=CASE WHEN lower(prior.email_real)=lower(OLD.email) THEN lower(NEW.email) ELSE prior.email_real END
 WHERE user_id=NEW.id;
 DELETE FROM klasse_identity.email_change_leases WHERE user_id=NEW.id AND operation_id=lease.operation_id;
 -- Preserve the existing audit store, but attribute the cross-service
 -- operation to the verified server-side operator, not the Auth system role.
 INSERT INTO public.audit_logs(escola_id,actor_id,user_id,portal,action,acao,entity,tabela,entity_id,registro_id,details,meta)
 VALUES(NULL,lease.actor_id,lease.actor_id,'outro','IDENTITY_EMAIL_CHANGED','IDENTITY_EMAIL_CHANGED','usuario','usuario',NEW.id::text,NEW.id::text,
 jsonb_build_object('operation_id',lease.operation_id),jsonb_build_object('operation_id',lease.operation_id));
 RETURN NEW;
END $$;
CREATE FUNCTION klasse_identity.guard_profile_login_email() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE address text;
BEGIN
 IF NOT klasse_identity.email_mirror_enabled(OLD.user_id) THEN RETURN NEW; END IF;
 IF NEW.email IS NOT DISTINCT FROM OLD.email AND NEW.email_auth IS NOT DISTINCT FROM OLD.email_auth THEN RETURN NEW; END IF;
 SELECT lower(u.email) INTO address FROM auth.users u WHERE u.id=OLD.user_id AND u.deleted_at IS NULL;
 IF address IS NULL OR lower(NEW.email) IS DISTINCT FROM address OR lower(NEW.email_auth) IS DISTINCT FROM address THEN
  RAISE EXCEPTION 'IDENTITY_EMAIL_AUTHORITY_MISMATCH' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_identity.email_mirror_enabled(uuid),klasse_identity.mirror_auth_email(),klasse_identity.guard_profile_login_email() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_identity.email_mirror_enabled(uuid) TO service_role;
CREATE TRIGGER identity_mirror_auth_email AFTER UPDATE OF email ON auth.users FOR EACH ROW EXECUTE FUNCTION klasse_identity.mirror_auth_email();
CREATE TRIGGER identity_guard_profile_login_email BEFORE UPDATE OF email,email_auth ON public.profiles FOR EACH ROW EXECUTE FUNCTION klasse_identity.guard_profile_login_email();

-- Reserve the audit namespace for trusted backend outcomes. Existing audit
-- table and other policies are preserved. No new audit store.
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY identity_recovery_audit_insert_fence ON public.audit_logs AS RESTRICTIVE FOR INSERT TO anon,authenticated
 WITH CHECK (coalesce(action,'') NOT LIKE 'IDENTITY_RECOVERY_%' AND coalesce(acao,'') NOT LIKE 'IDENTITY_RECOVERY_%' AND coalesce(action,'')<>'IDENTITY_EMAIL_CHANGED' AND coalesce(acao,'')<>'IDENTITY_EMAIL_CHANGED');
CREATE POLICY identity_recovery_audit_update_fence ON public.audit_logs AS RESTRICTIVE FOR UPDATE TO anon,authenticated
 USING (coalesce(action,'') NOT LIKE 'IDENTITY_RECOVERY_%' AND coalesce(acao,'') NOT LIKE 'IDENTITY_RECOVERY_%' AND coalesce(action,'')<>'IDENTITY_EMAIL_CHANGED' AND coalesce(acao,'')<>'IDENTITY_EMAIL_CHANGED')
 WITH CHECK (coalesce(action,'') NOT LIKE 'IDENTITY_RECOVERY_%' AND coalesce(acao,'') NOT LIKE 'IDENTITY_RECOVERY_%' AND coalesce(action,'')<>'IDENTITY_EMAIL_CHANGED' AND coalesce(acao,'')<>'IDENTITY_EMAIL_CHANGED');
CREATE POLICY identity_recovery_audit_delete_fence ON public.audit_logs AS RESTRICTIVE FOR DELETE TO anon,authenticated
 USING (coalesce(action,'') NOT LIKE 'IDENTITY_RECOVERY_%' AND coalesce(acao,'') NOT LIKE 'IDENTITY_RECOVERY_%' AND coalesce(action,'')<>'IDENTITY_EMAIL_CHANGED' AND coalesce(acao,'')<>'IDENTITY_EMAIL_CHANGED');
COMMIT;
