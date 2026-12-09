-- Candidate only. No domain policies, backfill or production activation.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE SCHEMA klasse_identity;
REVOKE ALL ON SCHEMA klasse_identity FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA klasse_identity TO authenticated;

-- Global, platform-owned catalogs. No tenant-customized definitions.
CREATE TABLE klasse_identity.roles (
 code text PRIMARY KEY, label text NOT NULL,
 scope_kind text NOT NULL CHECK(scope_kind IN ('school','teaching','class_direction')),
 UNIQUE(code,scope_kind)
);
CREATE TABLE klasse_identity.capabilities (
 code text PRIMARY KEY, domain text NOT NULL,
 CHECK(code ~ '^[a-z]+\.[a-z_]+$')
);
CREATE TABLE klasse_identity.role_capabilities (
 role_code text NOT NULL REFERENCES klasse_identity.roles,
 capability text NOT NULL REFERENCES klasse_identity.capabilities,
 PRIMARY KEY(role_code,capability)
);
-- Retains the existing membership identity. No second identity directory.
CREATE TABLE klasse_identity.membership_state (
 membership_id uuid PRIMARY KEY REFERENCES public.escola_users(id),
 state text NOT NULL CHECK(state IN ('active','suspended','closed')),
 changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE klasse_identity.assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 membership_id uuid NOT NULL REFERENCES klasse_identity.membership_state,
 role_code text NOT NULL,
 scope_kind text NOT NULL,
 FOREIGN KEY(role_code,scope_kind) REFERENCES klasse_identity.roles(code,scope_kind),
 valid_from timestamptz NOT NULL DEFAULT now(), valid_until timestamptz,
 revoked_at timestamptz, created_by uuid NOT NULL REFERENCES auth.users,
 operation_id uuid NOT NULL UNIQUE,
 CHECK(valid_until IS NULL OR valid_until>valid_from)
);
CREATE INDEX identity_assignments_lookup ON klasse_identity.assignments(membership_id,role_code) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX identity_assignment_unrevoked ON klasse_identity.assignments(membership_id,role_code) WHERE revoked_at IS NULL;
-- Possession of a capability never implies possession of a delegation.
-- Platform bootstrap only in this base: no public writer for delegation.
CREATE TABLE klasse_identity.delegations (
 membership_id uuid NOT NULL REFERENCES klasse_identity.membership_state,
 role_code text NOT NULL REFERENCES klasse_identity.roles,
 valid_until timestamptz NOT NULL,
 PRIMARY KEY(membership_id,role_code)
);
CREATE TABLE klasse_identity.domain_transition (
 school_id uuid NOT NULL REFERENCES public.escolas,
 domain text NOT NULL,
 mode text NOT NULL CHECK(mode IN ('legacy','shadow')),
 PRIMARY KEY(school_id,domain)
);
-- No 'enforced' mode exists until each domain's policies/writers are migrated.
CREATE TABLE klasse_identity.authority_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 school_id uuid NOT NULL REFERENCES public.escolas,
 actor_id uuid NOT NULL REFERENCES auth.users,
 membership_id uuid NOT NULL REFERENCES public.escola_users,
 action text NOT NULL CHECK(action IN ('assign','revoke','suspend','close')),
 assignment_id uuid REFERENCES klasse_identity.assignments,
 operation_id uuid NOT NULL UNIQUE, reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 5 AND 500)
);
CREATE INDEX identity_events_school ON klasse_identity.authority_events(school_id,id DESC);

INSERT INTO klasse_identity.roles VALUES
 ('director_general','Director Geral','school'),
 ('director_pedagogical','Director Pedagógico','school'),
 ('finance','Financeiro','school'),('secretary','Secretaria','school'),
 ('teacher','Professor','teaching'),('class_director','Director de turma','class_direction');
-- Conservative bootstrap matrix, versioned with SQL. No arbitrary wildcards.
INSERT INTO klasse_identity.capabilities VALUES
 ('academic.summary','academic'),('curriculum.read','academic'),
 ('curriculum.manage','academic'),('grades.read','academic'),
 ('finance.summary','finance'),('finance.read','finance'),
 ('payments.receive','finance'),('payments.validate','finance'),
 ('enrollments.read','enrollment'),('enrollments.create','enrollment');
INSERT INTO klasse_identity.role_capabilities VALUES
 ('director_general','academic.summary'),('director_general','finance.summary'),
 ('director_general','curriculum.read'),
 ('director_pedagogical','academic.summary'),('director_pedagogical','curriculum.read'),
 ('director_pedagogical','curriculum.manage'),('director_pedagogical','grades.read'),
 ('finance','finance.read'),('finance','payments.receive'),('finance','payments.validate'),
 ('secretary','enrollments.read'),('secretary','enrollments.create'),
 ('teacher','grades.read'),('class_director','grades.read');

CREATE FUNCTION klasse_identity.live_member(p_school uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE member uuid; rotation jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false) THEN RETURN NULL; END IF;
 rotation:=public.klasse_password_rotation_status();
 IF rotation->>'required' IS DISTINCT FROM 'false' OR rotation->>'session_stale' IS DISTINCT FROM 'false' THEN RETURN NULL; END IF;
 SELECT m.id INTO member FROM public.escola_users m
 JOIN klasse_identity.membership_state s ON s.membership_id=m.id AND s.state='active'
 JOIN public.profiles p ON p.user_id=m.user_id AND p.deleted_at IS NULL AND p.role::text<>'guest'
 JOIN public.escolas e ON e.id=m.escola_id AND e.tenant_type='k12' AND e.status='ativa'
 WHERE m.escola_id=p_school AND m.user_id=auth.uid() AND m.tenant_type='k12'
 AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions x WHERE x.school_id=p_school AND x.user_id=m.user_id);
 RETURN member;
END $$;

-- Resolve the resource and relationship from academic SSOT on every decision.
-- Teacher grants use the published curriculum + canonical turma_disciplinas.
-- No copied teacher/class/subject assignment is stored in Identity Core.
CREATE FUNCTION klasse_identity.scope_matches(p_scope text,p_school uuid,p_turma uuid,p_td uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN p_scope='school' THEN
   (p_turma IS NULL OR EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma AND t.escola_id=p_school))
   AND (p_td IS NULL OR EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.id=p_td AND td.escola_id=p_school AND (p_turma IS NULL OR td.turma_id=p_turma)))
 WHEN p_scope='teaching' THEN EXISTS(
   SELECT 1 FROM public.turma_disciplinas td
   JOIN public.professores p ON p.id=td.professor_id AND p.escola_id=td.escola_id AND p.profile_id=auth.uid()
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo
     AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
   JOIN public.curso_curriculos c ON c.id=cm.curso_curriculo_id AND c.escola_id=td.escola_id
     AND c.status='published' AND c.ano_letivo_id=t.ano_letivo_id
   WHERE td.id=p_td AND td.escola_id=p_school AND (p_turma IS NULL OR t.id=p_turma))
 WHEN p_scope='class_direction' THEN EXISTS(
   SELECT 1 FROM public.turmas t JOIN public.professores p ON p.id=t.diretor_turma_id
     AND p.escola_id=t.escola_id AND p.profile_id=auth.uid()
   WHERE t.id=p_turma AND t.escola_id=p_school
     AND (p_td IS NULL OR EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.id=p_td AND td.turma_id=t.id AND td.escola_id=p_school)))
 ELSE false END
$$;

CREATE FUNCTION klasse_identity.decide(p_school uuid,p_capability text,p_turma uuid DEFAULT NULL,p_td uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE member uuid; permitted boolean:=false; domain_name text; transition text;
BEGIN
 member:=klasse_identity.live_member(p_school);
 SELECT domain INTO domain_name FROM klasse_identity.capabilities WHERE code=p_capability;
 SELECT mode INTO transition FROM klasse_identity.domain_transition WHERE school_id=p_school AND domain=domain_name;
 IF member IS NOT NULL AND domain_name IS NOT NULL AND transition='shadow' THEN
   SELECT EXISTS(SELECT 1 FROM klasse_identity.assignments a
    JOIN klasse_identity.role_capabilities rc ON rc.role_code=a.role_code AND rc.capability=p_capability
    WHERE a.membership_id=member AND a.revoked_at IS NULL AND a.valid_from<=statement_timestamp()
      AND (a.valid_until IS NULL OR a.valid_until>statement_timestamp())
      AND klasse_identity.scope_matches(a.scope_kind,p_school,p_turma,p_td)) INTO permitted;
 END IF;
 RETURN jsonb_build_object('version',1,'subject_id',auth.uid(),'school_id',p_school,
   'capability',p_capability,'mode',coalesce(transition,'legacy'),'candidate_allowed',permitted,
   'authoritative',false);
END $$;

CREATE FUNCTION public.klasse_identity_preview(p_school uuid,p_capability text,p_turma uuid DEFAULT NULL,p_td uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_identity.decide(p_school,p_capability,p_turma,p_td)
$$;

-- One network round trip for a bounded set of capabilities in one resource.
CREATE FUNCTION public.klasse_identity_preview_batch(p_school uuid,p_capabilities text[],p_turma uuid DEFAULT NULL,p_td uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_capabilities IS NULL OR cardinality(p_capabilities) NOT BETWEEN 1 AND 50
 OR array_position(p_capabilities,NULL) IS NOT NULL THEN
   RAISE EXCEPTION 'IDENTITY_BATCH_LIMIT' USING ERRCODE='22023';
 END IF;
 RETURN (SELECT jsonb_agg(klasse_identity.decide(p_school,c,p_turma,p_td) ORDER BY ordinal)
   FROM unnest(p_capabilities) WITH ORDINALITY AS requested(c,ordinal));
END $$;

-- Serializes authority changes in a school; business mutations must evaluate
-- authority inside their own transaction at eventual domain cutover.
CREATE FUNCTION klasse_identity.change_authority(p_school uuid,p_target uuid,p_action text,
 p_role text,p_assignment uuid,p_operation uuid,p_reason text,p_until timestamptz DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor_member uuid; target_member uuid; result_id uuid; previous klasse_identity.authority_events%ROWTYPE;
BEGIN
 IF p_operation IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 5 AND 500
 OR p_action IS NULL OR p_action NOT IN ('assign','revoke','suspend','close') THEN RAISE EXCEPTION 'IDENTITY_INVALID_COMMAND' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:'||p_school::text,0));
 actor_member:=klasse_identity.live_member(p_school);
 IF actor_member IS NULL OR p_target=auth.uid() THEN RAISE EXCEPTION 'IDENTITY_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
 SELECT m.id INTO target_member FROM public.escola_users m
 JOIN public.profiles p ON p.user_id=m.user_id AND p.deleted_at IS NULL AND p.role::text<>'guest'
 WHERE m.escola_id=p_school AND m.user_id=p_target AND m.tenant_type='k12' FOR UPDATE OF m;
 IF target_member IS NULL THEN RAISE EXCEPTION 'IDENTITY_TARGET_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO previous FROM klasse_identity.authority_events WHERE operation_id=p_operation;
 IF FOUND THEN
   IF previous.actor_id<>auth.uid() OR previous.school_id<>p_school OR previous.membership_id<>target_member OR previous.action<>p_action
   OR previous.reason<>p_reason OR (p_action='assign' AND NOT EXISTS(SELECT 1 FROM klasse_identity.assignments a WHERE a.id=previous.assignment_id AND a.role_code=p_role AND a.valid_until IS NOT DISTINCT FROM p_until))
   OR (p_action='revoke' AND previous.assignment_id IS DISTINCT FROM p_assignment)
   THEN RAISE EXCEPTION 'IDENTITY_IDEMPOTENCY_CONFLICT' USING ERRCODE='22023'; END IF;
   RETURN previous.assignment_id;
 END IF;
 -- Any local suspension/closure affects all roles; require explicit delegation
 -- for every current role as well, never authority inferred from a title.
 IF p_action IN ('suspend','close') THEN
   IF NOT EXISTS(SELECT 1 FROM klasse_identity.assignments WHERE membership_id=target_member AND revoked_at IS NULL)
   OR EXISTS(SELECT 1 FROM klasse_identity.assignments a WHERE a.membership_id=target_member AND a.revoked_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM klasse_identity.delegations d WHERE d.membership_id=actor_member AND d.role_code=a.role_code AND d.valid_until>statement_timestamp()))
   THEN RAISE EXCEPTION 'IDENTITY_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
 ELSE
   IF NOT EXISTS(SELECT 1 FROM klasse_identity.delegations d WHERE d.membership_id=actor_member AND d.role_code=p_role AND d.valid_until>statement_timestamp()
    AND (p_action='revoke' OR (p_until IS NOT NULL AND p_until>statement_timestamp() AND p_until<=d.valid_until)))
   THEN RAISE EXCEPTION 'IDENTITY_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_action='assign' THEN
   -- Activation/bootstrap is platform-controlled. Never reactivate implicitly.
   IF NOT EXISTS(SELECT 1 FROM klasse_identity.membership_state WHERE membership_id=target_member AND state='active') THEN RAISE EXCEPTION 'IDENTITY_TARGET_INACTIVE'; END IF;
   INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,valid_until,created_by,operation_id)
    SELECT target_member,r.code,r.scope_kind,p_until,auth.uid(),p_operation FROM klasse_identity.roles r WHERE r.code=p_role RETURNING id INTO result_id;
   IF result_id IS NULL THEN RAISE EXCEPTION 'IDENTITY_UNKNOWN_ROLE'; END IF;
 ELSIF p_action='revoke' THEN
   UPDATE klasse_identity.assignments SET revoked_at=clock_timestamp() WHERE id=p_assignment AND membership_id=target_member AND role_code=p_role AND revoked_at IS NULL RETURNING id INTO result_id;
   IF result_id IS NULL THEN RAISE EXCEPTION 'IDENTITY_ASSIGNMENT_NOT_FOUND'; END IF;
 ELSE
   UPDATE klasse_identity.membership_state SET state=CASE WHEN p_action='close' THEN 'closed' ELSE 'suspended' END,changed_at=clock_timestamp()
     WHERE membership_id=target_member AND state='active';
   IF NOT FOUND THEN RAISE EXCEPTION 'IDENTITY_TARGET_INACTIVE'; END IF;
   UPDATE klasse_identity.assignments SET revoked_at=clock_timestamp() WHERE membership_id=target_member AND revoked_at IS NULL;
 END IF;
 INSERT INTO klasse_identity.authority_events(school_id,actor_id,membership_id,action,assignment_id,operation_id,reason)
 VALUES(p_school,auth.uid(),target_member,p_action,result_id,p_operation,p_reason);
 RETURN result_id;
END $$;
CREATE FUNCTION public.klasse_identity_change(p_school uuid,p_target uuid,p_action text,p_role text,p_assignment uuid,p_operation uuid,p_reason text,p_until timestamptz DEFAULT NULL)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_identity.change_authority(p_school,p_target,p_action,p_role,p_assignment,p_operation,p_reason,p_until)
$$;

-- Private control-plane tables: deny direct Data API and SQL writes/reads.
ALTER TABLE klasse_identity.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_identity.capabilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_identity.role_capabilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_identity.membership_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_identity.assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_identity.delegations ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_identity.domain_transition ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_identity.authority_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA klasse_identity FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA klasse_identity FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA klasse_identity FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_identity.decide(uuid,text,uuid,uuid),klasse_identity.change_authority(uuid,uuid,text,text,uuid,uuid,text,timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.klasse_identity_preview(uuid,text,uuid,uuid),public.klasse_identity_change(uuid,uuid,text,text,uuid,uuid,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_preview(uuid,text,uuid,uuid),public.klasse_identity_change(uuid,uuid,text,text,uuid,uuid,text,timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.klasse_identity_preview_batch(uuid,text[],uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_preview_batch(uuid,text[],uuid,uuid) TO authenticated;
COMMIT;
