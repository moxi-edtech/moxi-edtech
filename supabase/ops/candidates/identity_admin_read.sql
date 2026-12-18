-- Candidate only. Explicit opt-in read plane, separate from shadow business decisions.
-- platform_read_only: platform pilot; read_only: later explicitly delegated school consultation.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
ALTER TABLE klasse_identity.domain_transition DROP CONSTRAINT domain_transition_mode_check;
ALTER TABLE klasse_identity.domain_transition ADD CONSTRAINT domain_transition_mode_check CHECK(
 (domain='identity_admin' AND mode IN ('legacy','platform_read_only','read_only')) OR
 (domain<>'identity_admin' AND mode IN ('legacy','shadow')));
INSERT INTO klasse_identity.capabilities VALUES
 ('identity.directory_read','identity_admin'),('identity.academic_directory_read','identity_admin');
INSERT INTO klasse_identity.role_capabilities VALUES
 ('director_general','identity.directory_read'),('director_pedagogical','identity.academic_directory_read');
CREATE INDEX identity_admin_event_membership ON klasse_identity.authority_events(school_id,membership_id,id DESC);

CREATE FUNCTION klasse_identity.admin_global() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE rotation jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false) THEN RETURN false; END IF;
 rotation:=public.klasse_password_rotation_status();
 IF rotation->>'required' IS DISTINCT FROM 'false' OR rotation->>'session_stale' IS DISTINCT FROM 'false' THEN RETURN false; END IF;
 RETURN EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid()
   AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'));
END $$;

CREATE FUNCTION klasse_identity.admin_scope(p_school uuid,p_portal text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE member uuid; required_cap text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.escolas e JOIN klasse_identity.domain_transition dt
  ON dt.school_id=e.id AND dt.domain='identity_admin' AND dt.mode IN ('platform_read_only','read_only')
  WHERE e.id=p_school AND e.tenant_type='k12' AND e.status='ativa') THEN RETURN NULL; END IF;
 IF p_portal='superadmin' THEN
   RETURN CASE WHEN klasse_identity.admin_global() THEN 'all' ELSE NULL END;
 END IF;
 -- Pilot: global consultation must not also open the school directory.
 IF NOT EXISTS(SELECT 1 FROM klasse_identity.domain_transition dt
   WHERE dt.school_id=p_school AND dt.domain='identity_admin' AND dt.mode='read_only') THEN RETURN NULL; END IF;
 required_cap:=CASE p_portal WHEN 'operacoes' THEN 'identity.directory_read'
   WHEN 'admin' THEN 'identity.academic_directory_read' END;
 IF required_cap IS NULL THEN RETURN NULL; END IF;
 member:=klasse_identity.live_member(p_school);
 IF NOT EXISTS(SELECT 1 FROM klasse_identity.assignments a JOIN klasse_identity.role_capabilities c ON c.role_code=a.role_code
   WHERE a.membership_id=member AND a.scope_kind='school' AND c.capability=required_cap
   AND a.revoked_at IS NULL AND a.superseded_at IS NULL AND a.valid_from<=statement_timestamp()
   AND (a.valid_until IS NULL OR a.valid_until>statement_timestamp())) THEN RETURN NULL; END IF;
 RETURN CASE p_portal WHEN 'admin' THEN 'academic' ELSE 'all' END;
END $$;

-- Scope names come from the academic relation and the same predicate used by
-- the candidate evaluator. No stored copies, and no impersonation endpoint.
CREATE FUNCTION klasse_identity.admin_scope_labels(p_subject uuid,p_school uuid,p_scope text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN p_scope='school' THEN '[]'::jsonb ELSE coalesce((
  SELECT jsonb_agg(x.nome ORDER BY x.nome,x.id) FROM (
   SELECT DISTINCT t.id,t.nome FROM (
    SELECT td.turma_id,td.id AS td_id FROM public.professores p
    JOIN public.turma_disciplinas td ON td.escola_id=p.escola_id AND td.professor_id=p.id
    WHERE p_scope='teaching' AND p.escola_id=p_school AND p.profile_id=p_subject
    UNION ALL
    SELECT t.id,NULL::uuid FROM public.professores p
    JOIN public.turmas t ON t.escola_id=p.escola_id AND t.diretor_turma_id=p.id
    WHERE p_scope='class_direction' AND p.escola_id=p_school AND p.profile_id=p_subject
   ) target JOIN public.turmas t ON t.id=target.turma_id AND t.escola_id=p_school
   WHERE klasse_identity.scope_matches_subject(p_subject,p_scope,p_school,t.id,target.td_id)
   ORDER BY t.nome,t.id LIMIT 11
  ) x
 ),'[]'::jsonb) END
$$;

CREATE VIEW klasse_identity.admin_assignments AS
 SELECT a.*,r.label,CASE WHEN a.revoked_at IS NOT NULL THEN 'revoked'
 WHEN a.superseded_at IS NOT NULL OR a.valid_until<=statement_timestamp() THEN 'expired'
 WHEN a.valid_from>statement_timestamp() THEN 'future'
 WHEN st.state IS DISTINCT FROM 'active' THEN 'blocked' ELSE 'active' END AS display_status
 FROM klasse_identity.assignments a JOIN klasse_identity.roles r ON r.code=a.role_code
 JOIN klasse_identity.membership_state st ON st.membership_id=a.membership_id;
REVOKE ALL ON klasse_identity.admin_assignments FROM PUBLIC,anon,authenticated,service_role;

-- Real global aggregates, restricted to opted-in K12 schools.
CREATE FUNCTION klasse_identity.admin_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF klasse_identity.admin_global() IS DISTINCT FROM true THEN RAISE EXCEPTION 'IDENTITY_ADMIN_DENIED' USING ERRCODE='42501'; END IF;
 RETURN (
 WITH schools AS MATERIALIZED (
  SELECT e.id,e.nome FROM public.escolas e JOIN klasse_identity.domain_transition dt
   ON dt.school_id=e.id AND dt.domain='identity_admin' AND dt.mode IN ('platform_read_only','read_only')
  WHERE e.tenant_type='k12' AND e.status='ativa'
 ), members AS MATERIALIZED (
  SELECT m.id,m.user_id,st.state FROM public.escola_users m JOIN schools e ON e.id=m.escola_id
  JOIN public.profiles p ON p.user_id=m.user_id AND p.deleted_at IS NULL
  JOIN klasse_identity.membership_state st ON st.membership_id=m.id WHERE m.tenant_type='k12'
 )
 SELECT jsonb_build_object('version',1,'schools',(SELECT count(*) FROM schools),
  'active_identities',(SELECT count(DISTINCT user_id) FROM members WHERE state='active'),
  'active_assignments',(SELECT count(*) FROM members m JOIN klasse_identity.admin_assignments a ON a.membership_id=m.id WHERE a.display_status='active'),
  'active_delegations',(SELECT count(*) FROM members m JOIN klasse_identity.delegations d ON d.membership_id=m.id
    WHERE m.state='active' AND d.revoked_at IS NULL AND d.valid_from<=statement_timestamp() AND d.valid_until>statement_timestamp()),
  'suspended_memberships',(SELECT count(*) FROM members WHERE state='suspended'),
  'events',coalesce((SELECT jsonb_agg(jsonb_build_object('action',x.action,'at',x.occurred_at,'role',x.label,'school',x.nome) ORDER BY x.id DESC)
    FROM (SELECT ev.id,ev.action,ev.occurred_at,r.label,e.nome FROM klasse_identity.authority_events ev
     JOIN schools e ON e.id=ev.school_id
     LEFT JOIN klasse_identity.assignments a ON a.id=ev.assignment_id AND a.membership_id=ev.membership_id
     LEFT JOIN klasse_identity.roles r ON r.code=a.role_code ORDER BY ev.id DESC LIMIT 10) x),'[]'::jsonb))
 );
END $$;

CREATE FUNCTION klasse_identity.admin_managed_user(p_user uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF klasse_identity.admin_global() IS DISTINCT FROM true THEN RAISE EXCEPTION 'IDENTITY_ADMIN_DENIED' USING ERRCODE='42501'; END IF;
 RETURN EXISTS(SELECT 1 FROM public.escola_users m JOIN public.escolas e ON e.id=m.escola_id AND e.tenant_type='k12'
  JOIN klasse_identity.membership_state st ON st.membership_id=m.id WHERE m.user_id=p_user AND m.tenant_type='k12');
END $$;

-- Enrich the existing platform users list, in bounded batches (no second
-- directory, no profile/tenant fallback, no per-row network requests).
CREATE FUNCTION klasse_identity.admin_user_grants(p_users uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF klasse_identity.admin_global() IS DISTINCT FROM true THEN RAISE EXCEPTION 'IDENTITY_ADMIN_DENIED' USING ERRCODE='42501'; END IF;
 IF p_users IS NULL OR cardinality(p_users) NOT BETWEEN 1 AND 25 OR array_position(p_users,NULL) IS NOT NULL
 THEN RAISE EXCEPTION 'IDENTITY_BATCH_LIMIT' USING ERRCODE='22023'; END IF;
 RETURN (SELECT jsonb_build_object('version',1,
 'managed_users',coalesce((SELECT jsonb_agg(DISTINCT eu.user_id) FROM public.escola_users eu JOIN public.escolas school ON school.id=eu.escola_id AND school.tenant_type='k12'
  JOIN klasse_identity.membership_state st2 ON st2.membership_id=eu.id WHERE eu.user_id=ANY(p_users) AND eu.tenant_type='k12'),'[]'::jsonb),
 'memberships',coalesce(jsonb_agg(jsonb_build_object(
  'user_id',m.user_id,'id',m.id,'school_id',e.id,'school_name',e.nome,'state',coalesce(st.state,'unmanaged'),
  'assignments',coalesce((SELECT jsonb_agg(jsonb_build_object('role',a.label,'scope',a.scope_kind,'status',a.display_status,
   'until',a.valid_until,'capabilities','[]'::jsonb,'scope_labels','[]'::jsonb) ORDER BY a.role_code)
   FROM klasse_identity.admin_assignments a WHERE a.membership_id=m.id AND a.display_status IN ('active','future','blocked')
    AND a.revoked_at IS NULL AND a.superseded_at IS NULL AND (a.valid_until IS NULL OR a.valid_until>statement_timestamp())),'[]'::jsonb))
   ORDER BY m.user_id,e.id),'[]'::jsonb))
 FROM (
  SELECT eu.id,eu.user_id,eu.escola_id FROM public.escola_users eu
  JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL
  JOIN public.escolas school ON school.id=eu.escola_id AND school.tenant_type='k12' AND school.status='ativa'
  JOIN klasse_identity.domain_transition dt ON dt.school_id=school.id AND dt.domain='identity_admin' AND dt.mode IN ('platform_read_only','read_only')
  WHERE eu.user_id=ANY(p_users) AND eu.tenant_type='k12' AND eu.papel NOT IN ('aluno','encarregado')
  ORDER BY eu.user_id,eu.id LIMIT 501
 ) m JOIN public.escolas e ON e.id=m.escola_id
 LEFT JOIN klasse_identity.membership_state st ON st.membership_id=m.id);
END $$;

-- Same query for directory and exact member detail. Subject id is a target,
-- never an actor or a grant. Historical and current assignments are labelled.
CREATE FUNCTION klasse_identity.admin_directory(p_school uuid,p_portal text,p_after uuid DEFAULT NULL,p_member uuid DEFAULT NULL,p_query text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE access_scope text;
BEGIN
 IF length(p_query)>100 THEN RAISE EXCEPTION 'IDENTITY_QUERY_LIMIT' USING ERRCODE='22023'; END IF;
 access_scope:=klasse_identity.admin_scope(p_school,p_portal);
 IF access_scope IS NULL THEN RAISE EXCEPTION 'IDENTITY_ADMIN_DENIED' USING ERRCODE='42501'; END IF;
 RETURN (
 WITH members AS MATERIALIZED (
  SELECT m.id,m.user_id,coalesce(nullif(btrim(p.nome),''),'Nome não registado') AS nome,st.state
  FROM public.escola_users m JOIN public.profiles p ON p.user_id=m.user_id AND p.deleted_at IS NULL
  LEFT JOIN klasse_identity.membership_state st ON st.membership_id=m.id
  WHERE m.escola_id=p_school AND m.tenant_type='k12'
   AND (p_member IS NULL OR m.id=p_member) AND (p_after IS NULL OR m.id>p_after)
   -- ILIKE keeps the literal substring semantics of strpos while allowing the
   -- existing trigram index ix_search_profiles_nome_trgm to be used.
   AND (p_query IS NULL OR p.nome ILIKE '%' || replace(replace(replace(p_query,'\','\\'),'%','\%'),'_','\_') || '%' ESCAPE '\')
   AND (m.papel IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','diretor','diretor_geral','diretor_pedagogico','secretaria','secretaria_financeiro','financeiro','professor')
    OR (m.papel NOT IN ('aluno','encarregado') AND EXISTS(SELECT 1 FROM klasse_identity.assignments a WHERE a.membership_id=m.id AND a.revoked_at IS NULL AND a.superseded_at IS NULL AND (a.valid_until IS NULL OR a.valid_until>statement_timestamp()))))
   AND (access_scope='all' OR m.papel IN ('professor','diretor_pedagogico') OR EXISTS(
    SELECT 1 FROM klasse_identity.assignments a WHERE a.membership_id=m.id AND a.role_code IN ('teacher','class_director','director_pedagogical')
     -- Keep former academic functions discoverable for explicit reactivation.
     -- The academic projection below still excludes administrative functions.
     ))
  ORDER BY m.id LIMIT 26
 )
 SELECT jsonb_build_object('version',1,'school_id',p_school,'school_name',(SELECT nome FROM public.escolas WHERE id=p_school),'scope',access_scope,'authoritative',false,
 'members',coalesce(jsonb_agg(jsonb_build_object('id',m.id,'user_id',m.user_id,'name',m.nome,'state',coalesce(m.state,'unmanaged'),
 'assignments',coalesce((SELECT jsonb_agg(jsonb_build_object('role',a.label,'scope',a.scope_kind,
  'status',a.display_status,
  'scope_labels',CASE WHEN p_member IS NOT NULL AND a.display_status='active' THEN klasse_identity.admin_scope_labels(m.user_id,p_school,a.scope_kind) ELSE '[]'::jsonb END,
  'until',a.valid_until,
  'capabilities',coalesce((SELECT jsonb_agg(c.capability ORDER BY c.capability) FROM klasse_identity.role_capabilities c WHERE c.role_code=a.role_code
   AND (access_scope='all' OR EXISTS(SELECT 1 FROM klasse_identity.capabilities cap WHERE cap.code=c.capability AND cap.domain='academic'))),'[]'::jsonb))
  ORDER BY a.valid_from DESC,a.id) FROM (SELECT a.* FROM klasse_identity.admin_assignments a
   WHERE a.membership_id=m.id AND (access_scope='all' OR a.role_code IN ('teacher','class_director','director_pedagogical'))
   AND (p_member IS NOT NULL OR (a.revoked_at IS NULL AND a.superseded_at IS NULL AND (a.valid_until IS NULL OR a.valid_until>statement_timestamp())))
   ORDER BY (a.revoked_at IS NULL AND a.superseded_at IS NULL AND (a.valid_until IS NULL OR a.valid_until>statement_timestamp())) DESC,a.valid_from DESC,a.id LIMIT (CASE WHEN p_member IS NULL THEN 6 ELSE 30 END)) a),'[]'::jsonb),
 'events',CASE WHEN p_member IS NULL THEN '[]'::jsonb ELSE coalesce((
   SELECT jsonb_agg(jsonb_build_object('action',ev.action,'at',ev.occurred_at,'role',ev.label) ORDER BY ev.id DESC)
   FROM (SELECT ev.id,ev.action,ev.occurred_at,r.label FROM klasse_identity.authority_events ev
    LEFT JOIN klasse_identity.assignments a ON a.id=ev.assignment_id AND a.membership_id=ev.membership_id
    LEFT JOIN klasse_identity.roles r ON r.code=a.role_code
    WHERE ev.school_id=p_school AND ev.membership_id=m.id
      AND (access_scope='all' OR a.role_code IN ('teacher','class_director','director_pedagogical'))
    ORDER BY ev.id DESC LIMIT 25) ev),'[]'::jsonb) END
 ) ORDER BY m.id),'[]'::jsonb)) FROM members m
 );
END $$;

-- Identity-level context, not a second directory. Includes real K12 links
-- even when that school's authority detail is not opted in.
CREATE FUNCTION klasse_identity.admin_profile_context(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF klasse_identity.admin_global() IS DISTINCT FROM true THEN RAISE EXCEPTION 'IDENTITY_ADMIN_DENIED' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('version',1,'user_id',p.user_id,'name',p.nome,'email',coalesce(p.email_real,p.email),'phone',p.telefone,
 'formation_link',p.role::text IN ('formacao_admin','formacao_secretaria','formacao_financeiro','formador','formando')
 OR EXISTS(SELECT 1 FROM public.escola_users m JOIN public.escolas e ON e.id=m.escola_id WHERE m.user_id=p_user AND e.tenant_type<>'k12'),
 'managed',EXISTS(SELECT 1 FROM public.escola_users m JOIN klasse_identity.membership_state st ON st.membership_id=m.id WHERE m.user_id=p_user),
 'memberships',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'school_id',x.school_id,'school_name',x.school_name,
  'state',x.state,'legacy_role',x.papel,'authority_read',x.authority_read) ORDER BY x.school_name,x.id) FROM (
    SELECT m.id,e.id school_id,e.nome school_name,coalesce(st.state,'unmanaged') state,m.papel,
      (e.status='ativa' AND EXISTS(SELECT 1 FROM klasse_identity.domain_transition dt
        WHERE dt.school_id=e.id AND dt.domain='identity_admin' AND dt.mode IN ('platform_read_only','read_only'))) AS authority_read
    FROM public.escola_users m JOIN public.escolas e ON e.id=m.escola_id AND e.tenant_type='k12'
    LEFT JOIN klasse_identity.membership_state st ON st.membership_id=m.id
    WHERE m.user_id=p_user AND m.tenant_type='k12' ORDER BY e.nome,m.id LIMIT 501
  ) x),'[]'::jsonb),
 'security',jsonb_build_object('auth_present',u.id IS NOT NULL AND u.deleted_at IS NULL,
  'blocked_until',CASE WHEN u.banned_until>statement_timestamp() THEN u.banned_until ELSE NULL END,
  'sessions',(SELECT count(*) FROM auth.sessions se WHERE se.user_id=p_user AND (se.not_after IS NULL OR se.not_after>statement_timestamp()))))
 INTO result FROM public.profiles p LEFT JOIN auth.users u ON u.id=p.user_id WHERE p.user_id=p_user AND p.deleted_at IS NULL;
 RETURN result;
END $$;
CREATE FUNCTION public.klasse_identity_admin_profile_context(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_identity.admin_profile_context(p_user)
$$;
REVOKE ALL ON FUNCTION klasse_identity.admin_profile_context(uuid),public.klasse_identity_admin_profile_context(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_identity.admin_profile_context(uuid),public.klasse_identity_admin_profile_context(uuid) TO authenticated;

-- Read-only conflict check; global_admin's existing SELECT RLS may only
-- expose its own school, so a direct caller-side scan is insufficient.
CREATE FUNCTION klasse_identity.admin_phone_conflict(p_user uuid,p_phone text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF klasse_identity.admin_global() IS DISTINCT FROM true THEN RAISE EXCEPTION 'IDENTITY_ADMIN_DENIED' USING ERRCODE='42501'; END IF;
 RETURN EXISTS(SELECT 1 FROM public.profiles p WHERE p.telefone=p_phone AND p.user_id<>p_user AND p.deleted_at IS NULL);
END $$;
REVOKE ALL ON FUNCTION klasse_identity.admin_phone_conflict(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_identity.admin_phone_conflict(uuid,text) TO authenticated;

-- The existing profile writer's K12 personal-fields operation. INVOKER:
-- existing RLS, column constraints and audit trigger remain in force.
-- Recheck global authority in the same database statement as the update.
CREATE FUNCTION public.klasse_identity_admin_update_profile(
 p_user uuid,p_name text,p_phone text,p_expected_name text,p_expected_phone text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE ctx jsonb; changed jsonb;
BEGIN
 ctx:=public.klasse_identity_admin_profile_context(p_user);
 IF ctx IS NULL OR ctx->>'formation_link' IS DISTINCT FROM 'false' THEN
   RAISE EXCEPTION 'IDENTITY_PROFILE_UNAVAILABLE' USING ERRCODE='42501';
 END IF;
 IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 200
 OR (p_phone IS DISTINCT FROM p_expected_phone AND p_phone IS NOT NULL
   AND (length(p_phone)>40 OR p_phone !~ '^[+0-9() .-]+$')) THEN
   RAISE EXCEPTION 'IDENTITY_PROFILE_INVALID' USING ERRCODE='22023';
 END IF;
 IF p_phone IS DISTINCT FROM p_expected_phone AND p_phone IS NOT NULL THEN
   -- Serializes this command's exact contact-identifier checks. Other legacy
   -- phone writers must converge before declaring global alias uniqueness.
   -- A business conflict is not a serialization failure: affected PostgREST
   -- versions automatically retry 40001. PT409 returns the conflict once.
   IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('identity-profile-phone:'||p_phone,0)) THEN
     RAISE EXCEPTION 'IDENTITY_PROFILE_CONFLICT' USING ERRCODE='PT409';
   END IF;
   IF klasse_identity.admin_phone_conflict(p_user,p_phone) THEN
     RAISE EXCEPTION 'IDENTITY_PHONE_CONFLICT' USING ERRCODE='23505';
   END IF;
 END IF;
 UPDATE public.profiles p SET nome=btrim(p_name),telefone=p_phone
  WHERE p.user_id=p_user AND p.deleted_at IS NULL AND p.nome IS NOT DISTINCT FROM p_expected_name
    AND p.telefone IS NOT DISTINCT FROM p_expected_phone
  RETURNING jsonb_build_object('user_id',p.user_id,'nome',p.nome,'telefone',p.telefone) INTO changed;
 IF changed IS NULL THEN RAISE EXCEPTION 'IDENTITY_PROFILE_CONFLICT' USING ERRCODE='PT409'; END IF;
 RETURN changed;
EXCEPTION WHEN lock_not_available THEN
 RAISE EXCEPTION 'IDENTITY_PROFILE_CONFLICT' USING ERRCODE='PT409';
END $$;
REVOKE ALL ON FUNCTION public.klasse_identity_admin_update_profile(uuid,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_admin_update_profile(uuid,text,text,text,text) TO authenticated;

-- Global profile activity: only redacted operation metadata, never snapshots.
-- The installed audit trigger writes profile user_id inside before/after;
-- direct entity_id is absent because profiles has user_id rather than id.
-- Supporting indexes on existing hot tables live in identity_admin_read_indexes.sql
-- and are built CONCURRENTLY outside this transaction.
CREATE FUNCTION klasse_identity.admin_profile_history(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF klasse_identity.admin_global() IS DISTINCT FROM true THEN RAISE EXCEPTION 'IDENTITY_ADMIN_DENIED' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('version',1,'user_id',p_user,'events',coalesce((
  SELECT jsonb_agg(jsonb_build_object('action',x.action,'at',x.created_at) ORDER BY x.created_at DESC)
  FROM (SELECT coalesce(a.action,a.acao) AS action,a.created_at FROM public.audit_logs a
    WHERE a.created_at IS NOT NULL AND (
      (a.entity='profiles' AND coalesce(a.after->>'user_id',a.before->>'user_id')=p_user::text)
      OR (a.entity='usuario' AND a.entity_id=p_user::text AND a.portal='super_admin'))
    AND coalesce(a.action,a.acao) IN ('CREATE','UPDATE','DELETE','USUARIO_ATUALIZADO','RESET_PASSWORD_FORCADO','RESET_PASSWORD_SOLICITADO')
    ORDER BY a.created_at DESC LIMIT 25) x
 ),'[]'::jsonb));
END $$;
CREATE FUNCTION public.klasse_identity_admin_profile_history(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_identity.admin_profile_history(p_user)
$$;
REVOKE ALL ON FUNCTION klasse_identity.admin_profile_history(uuid),public.klasse_identity_admin_profile_history(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_identity.admin_profile_history(uuid),public.klasse_identity_admin_profile_history(uuid) TO authenticated;
-- Navigation projection only, derived from the same read-plane capabilities.
CREATE FUNCTION public.klasse_identity_admin_portals(p_school uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT ARRAY(SELECT portal FROM unnest(ARRAY['operacoes','admin']) portal
  WHERE klasse_identity.admin_scope(p_school,portal) IS NOT NULL)
$$;
CREATE FUNCTION public.klasse_identity_admin_access(p_school uuid,p_portal text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_identity.admin_scope(p_school,p_portal) IS NOT NULL
$$;
CREATE FUNCTION public.klasse_identity_admin_managed_user(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_identity.admin_managed_user(p_user)
$$;
CREATE FUNCTION public.klasse_identity_admin_overview() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_identity.admin_overview()
$$;
CREATE FUNCTION public.klasse_identity_admin_user_grants(p_users uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_identity.admin_user_grants(p_users)
$$;
CREATE FUNCTION public.klasse_identity_admin_directory(p_school uuid,p_portal text,p_after uuid DEFAULT NULL,p_member uuid DEFAULT NULL,p_query text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_identity.admin_directory(p_school,p_portal,p_after,p_member,p_query)
$$;
REVOKE ALL ON FUNCTION klasse_identity.admin_global(),klasse_identity.admin_scope(uuid,text),
 klasse_identity.admin_scope_labels(uuid,uuid,text),klasse_identity.admin_managed_user(uuid),klasse_identity.admin_overview(),klasse_identity.admin_user_grants(uuid[]),
 klasse_identity.admin_directory(uuid,text,uuid,uuid,text),public.klasse_identity_admin_access(uuid,text),public.klasse_identity_admin_portals(uuid),
 public.klasse_identity_admin_managed_user(uuid),public.klasse_identity_admin_overview(),public.klasse_identity_admin_user_grants(uuid[]),public.klasse_identity_admin_directory(uuid,text,uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_identity.admin_scope(uuid,text),klasse_identity.admin_managed_user(uuid),klasse_identity.admin_overview(),klasse_identity.admin_user_grants(uuid[]),
 klasse_identity.admin_directory(uuid,text,uuid,uuid,text),public.klasse_identity_admin_access(uuid,text),public.klasse_identity_admin_portals(uuid),
 public.klasse_identity_admin_managed_user(uuid),public.klasse_identity_admin_overview(),public.klasse_identity_admin_user_grants(uuid[]),public.klasse_identity_admin_directory(uuid,text,uuid,uuid,text) TO authenticated;
COMMIT;
