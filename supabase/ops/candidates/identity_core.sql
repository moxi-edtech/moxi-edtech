-- Candidate only. No domain policies, backfill or production activation.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE SCHEMA klasse_identity;
REVOKE ALL ON SCHEMA klasse_identity FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA klasse_identity TO authenticated;
-- Dedicated, non-login executor, not owner of any tables.
CREATE ROLE klasse_identity_executor NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA klasse_identity TO klasse_identity_executor;
-- The installer may administer the role, but API principals cannot assume it.
-- Use a resolved identifier: older Supabase supautils builds crash on the
-- CURRENT_USER RoleSpec in GRANT/REVOKE (supabase/postgres#2348).
DO $$ BEGIN
 EXECUTE format('GRANT klasse_identity_executor TO %I WITH SET TRUE, INHERIT FALSE',current_user);
END $$;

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
 changed_at timestamptz NOT NULL DEFAULT now(),
 suspended_at timestamptz,
 session_valid_after timestamptz NOT NULL DEFAULT '-infinity',
 legacy_blocked boolean NOT NULL DEFAULT false
);
CREATE TABLE klasse_identity.assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 membership_id uuid NOT NULL REFERENCES klasse_identity.membership_state,
 role_code text NOT NULL,
 scope_kind text NOT NULL,
 FOREIGN KEY(role_code,scope_kind) REFERENCES klasse_identity.roles(code,scope_kind),
 valid_from timestamptz NOT NULL DEFAULT now(), valid_until timestamptz,
 revoked_at timestamptz, created_by uuid NOT NULL REFERENCES auth.users,
 superseded_at timestamptz,
 operation_id uuid NOT NULL UNIQUE,
 CHECK(valid_until IS NULL OR valid_until>valid_from),
 CHECK(superseded_at IS NULL OR (valid_until IS NOT NULL AND superseded_at>=valid_until)),
 UNIQUE(id,membership_id)
);
CREATE INDEX identity_assignments_lookup ON klasse_identity.assignments(membership_id,role_code) WHERE revoked_at IS NULL AND superseded_at IS NULL;
CREATE UNIQUE INDEX identity_assignment_unrevoked ON klasse_identity.assignments(membership_id,role_code) WHERE revoked_at IS NULL AND superseded_at IS NULL;
-- Possession of a capability never implies possession of a delegation.
-- Platform bootstrap only in this base: no public writer for delegation.
CREATE TABLE klasse_identity.delegations (
 membership_id uuid NOT NULL REFERENCES klasse_identity.membership_state,
 role_code text NOT NULL REFERENCES klasse_identity.roles,
 valid_until timestamptz NOT NULL,
 valid_from timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
 CHECK(valid_until>valid_from),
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
 action text NOT NULL CHECK(action IN ('assign','revoke','suspend','close','reactivate')),
 transitioned_at timestamptz,
 assignment_id uuid,
 FOREIGN KEY(assignment_id,membership_id) REFERENCES klasse_identity.assignments(id,membership_id),
 replaced_assignment_id uuid,
 FOREIGN KEY(replaced_assignment_id,membership_id) REFERENCES klasse_identity.assignments(id,membership_id),
 operation_id uuid NOT NULL UNIQUE, reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 5 AND 500)
);
CREATE INDEX identity_events_school ON klasse_identity.authority_events(school_id,id DESC);
CREATE INDEX identity_events_suspend_lookup ON klasse_identity.authority_events(membership_id,transitioned_at) WHERE action='suspend';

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
 ('finance','finance.read'),('finance','payments.receive'), -- validation awaits transactional segregation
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
 AND EXISTS(SELECT 1 FROM auth.sessions session
   WHERE session.user_id=m.user_id AND session.created_at>=s.session_valid_after
   AND session.id=CASE WHEN auth.jwt()->>'session_id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     THEN (auth.jwt()->>'session_id')::uuid ELSE NULL END)
 AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions x WHERE x.school_id=p_school AND x.user_id=m.user_id);
 RETURN member;
END $$;

-- Resolve the resource and relationship from academic SSOT on every decision.
-- Teacher grants use the published curriculum + canonical turma_disciplinas.
-- No copied teacher/class/subject assignment is stored in Identity Core.
CREATE FUNCTION klasse_identity.scope_matches_subject(p_subject uuid,p_scope text,p_school uuid,p_turma uuid,p_td uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN p_scope='school' THEN
   (p_turma IS NULL OR EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma AND t.escola_id=p_school))
   AND (p_td IS NULL OR EXISTS(SELECT 1 FROM public.turma_disciplinas td
      JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
      WHERE td.id=p_td AND td.escola_id=p_school AND (p_turma IS NULL OR td.turma_id=p_turma)))
 WHEN p_scope='teaching' THEN EXISTS(
   SELECT 1 FROM public.turma_disciplinas td
   JOIN public.professores p ON p.id=td.professor_id AND p.escola_id=td.escola_id AND p.profile_id=p_subject
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.disciplina_id IS NOT NULL
     AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
   JOIN public.curso_curriculos c ON c.id=cm.curso_curriculo_id AND c.escola_id=td.escola_id
     AND c.status='published' AND c.ano_letivo_id=t.ano_letivo_id
   WHERE td.id=p_td AND td.escola_id=p_school AND (p_turma IS NULL OR t.id=p_turma)
   -- Reject competing canonical offerings before ownership, as in the
   -- teacher workspace. A duplicate professor identity is also ambiguous.
   AND NOT EXISTS(SELECT 1 FROM public.professores other
     WHERE other.escola_id=p.escola_id AND other.profile_id=p.profile_id AND other.id<>p.id)
   AND NOT EXISTS(
     SELECT 1 FROM public.turma_disciplinas conflict
     JOIN public.curso_matriz cm2 ON cm2.id=conflict.curso_matriz_id AND cm2.escola_id=conflict.escola_id
       AND cm2.ativo AND cm2.disciplina_id=cm.disciplina_id AND cm2.curso_id=t.curso_id AND cm2.classe_id=t.classe_id
     JOIN public.curso_curriculos c2 ON c2.id=cm2.curso_curriculo_id AND c2.escola_id=conflict.escola_id
       AND c2.status='published' AND c2.ano_letivo_id=t.ano_letivo_id
     WHERE conflict.escola_id=td.escola_id AND conflict.turma_id=t.id AND conflict.id<>td.id
   ))
 WHEN p_scope='class_direction' THEN EXISTS(
   SELECT 1 FROM public.turmas t JOIN public.professores p ON p.id=t.diretor_turma_id
     AND p.escola_id=t.escola_id AND p.profile_id=p_subject
   JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo AND y.arquivado_em IS NULL
   WHERE t.id=p_turma AND t.escola_id=p_school AND t.session_id=t.ano_letivo_id
     AND NOT EXISTS(SELECT 1 FROM public.professores other
       WHERE other.escola_id=p.escola_id AND other.profile_id=p.profile_id AND other.id<>p.id)
     AND (p_td IS NULL OR EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.id=p_td AND td.turma_id=t.id AND td.escola_id=p_school)))
 ELSE false END
$$;

CREATE FUNCTION klasse_identity.scope_matches(p_scope text,p_school uuid,p_turma uuid,p_td uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_identity.scope_matches_subject(auth.uid(),p_scope,p_school,p_turma,p_td)
$$;

-- One identity resolution and one evaluation per distinct active scope.
CREATE FUNCTION klasse_identity.decide_batch(p_school uuid,p_capabilities text[],p_turma uuid,p_td uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE member uuid;
BEGIN
 IF p_capabilities IS NULL OR cardinality(p_capabilities) NOT BETWEEN 1 AND 50
 OR array_position(p_capabilities,NULL) IS NOT NULL
 OR EXISTS(SELECT 1 FROM unnest(p_capabilities) c WHERE length(c)>128 OR btrim(c)='')
 THEN RAISE EXCEPTION 'IDENTITY_BATCH_LIMIT' USING ERRCODE='22023'; END IF;
 member:=klasse_identity.live_member(p_school);
 RETURN (
   WITH active_roles AS MATERIALIZED (
     SELECT DISTINCT a.role_code,a.scope_kind FROM klasse_identity.assignments a
     WHERE a.membership_id=member AND a.revoked_at IS NULL AND a.superseded_at IS NULL
       AND a.valid_from<=statement_timestamp() AND (a.valid_until IS NULL OR a.valid_until>statement_timestamp())
   ), scopes AS MATERIALIZED (
     SELECT k.scope_kind,klasse_identity.scope_matches(k.scope_kind,p_school,p_turma,p_td) AS matches
     FROM (SELECT DISTINCT scope_kind FROM active_roles) k
   ), granted AS MATERIALIZED (
     SELECT DISTINCT rc.capability FROM active_roles a JOIN scopes sc ON sc.scope_kind=a.scope_kind AND sc.matches
     JOIN klasse_identity.role_capabilities rc ON rc.role_code=a.role_code
   )
   SELECT jsonb_agg(jsonb_build_object('version',1,'subject_id',auth.uid(),'school_id',p_school,
     'capability',r.capability,'turma_id',p_turma,'turma_disciplina_id',p_td,
     'mode',coalesce(dt.mode,'legacy'),'candidate_allowed',coalesce(dt.mode='shadow' AND g.capability IS NOT NULL,false),
     'authoritative',false) ORDER BY r.ordinal)
   FROM unnest(p_capabilities) WITH ORDINALITY AS r(capability,ordinal)
   LEFT JOIN klasse_identity.capabilities c ON c.code=r.capability
   LEFT JOIN klasse_identity.domain_transition dt ON member IS NOT NULL AND dt.school_id=p_school AND dt.domain=c.domain AND dt.mode IN ('shadow','legacy')
   LEFT JOIN granted g ON g.capability=r.capability
 );
END $$;
-- Public wrappers are the only callable surface for API principals. They run as
-- the installer, which owns the private evaluator; the private function itself
-- is not granted to authenticated.
CREATE FUNCTION public.klasse_identity_preview(p_school uuid,p_capability text,p_turma uuid DEFAULT NULL,p_td uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_identity.decide_batch(p_school,ARRAY[p_capability],p_turma,p_td)->0
$$;
CREATE FUNCTION public.klasse_identity_preview_batch(p_school uuid,p_capabilities text[],p_turma uuid DEFAULT NULL,p_td uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_identity.decide_batch(p_school,p_capabilities,p_turma,p_td)
$$;

-- Hosted Supabase does not let the installer grant arbitrary privileges
-- on auth schema. Read the signed request identity through a private,
-- read-only helper owned by the installer; no actor ID input.
CREATE FUNCTION klasse_identity.actor_uid() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid()
$$;

-- Private helper locks existing memberships without granting the executor
-- any DML on public tables. Caller must re-check live authority afterwards.
CREATE FUNCTION klasse_identity.lock_members(p_school uuid,p_target uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE member uuid;
BEGIN
 IF auth.uid() IS NULL OR p_school IS NULL OR p_target IS NULL OR p_target=auth.uid()
 OR klasse_identity.live_member(p_school) IS NULL THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.escola_users m WHERE m.escola_id=p_school AND m.tenant_type='k12'
  AND m.user_id IN (auth.uid(),p_target) ORDER BY m.id FOR UPDATE;
 -- Lock the actor's delegation rows too; SELECT FOR SHARE under the
 -- restricted executor would otherwise also apply its UPDATE policies.
 PERFORM 1 FROM klasse_identity.delegations d
 JOIN public.escola_users m ON m.id=d.membership_id
 WHERE m.escola_id=p_school AND m.user_id IN (auth.uid(),p_target)
 ORDER BY d.membership_id,d.role_code FOR SHARE OF d;
 SELECT m.id INTO member FROM public.escola_users m
 JOIN public.profiles p ON p.user_id=m.user_id AND p.deleted_at IS NULL AND p.role::text<>'guest'
 JOIN public.escolas e ON e.id=m.escola_id AND e.tenant_type='k12' AND e.status='ativa'
 WHERE m.escola_id=p_school AND m.user_id=p_target AND m.tenant_type='k12';
 RETURN member;
END $$;

CREATE FUNCTION klasse_identity.write_school(p_target_member uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT m.escola_id FROM public.escola_users m
 WHERE m.id=p_target_member AND m.tenant_type='k12' AND m.user_id<>auth.uid()
 AND klasse_identity.live_member(m.escola_id) IS NOT NULL
$$;

-- Independent role-level RLS fence: executor membership in the same
-- school is not sufficient without a live delegation for the exact role.
CREATE FUNCTION klasse_identity.can_delegate(p_target_member uuid,p_role text,p_until timestamptz DEFAULT NULL)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_identity.delegations d
  WHERE d.membership_id=klasse_identity.live_member(klasse_identity.write_school(p_target_member))
    AND d.role_code=p_role AND d.revoked_at IS NULL AND d.valid_from<=clock_timestamp()
    AND d.valid_until>clock_timestamp()
    AND (p_until IS NULL OR (p_until>clock_timestamp() AND p_until<=d.valid_until)))
$$;

-- Table-level fence for the final suspension step, independently of the
-- writer's preflight. All live/future authority must already be revoked in
-- this command, and the actor must still be able to revoke every affected role.
-- VOLATILE observes the preceding revocations in the same transaction.
CREATE FUNCTION klasse_identity.can_finish_suspension(p_target_member uuid,p_changed_at timestamptz)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 WITH affected AS MATERIALIZED (
   SELECT a.role_code FROM klasse_identity.assignments a
   WHERE a.membership_id=p_target_member AND a.revoked_at=p_changed_at
     AND a.superseded_at IS NULL
   UNION
   SELECT d.role_code FROM klasse_identity.delegations d
   WHERE d.membership_id=p_target_member AND d.revoked_at=p_changed_at
 )
 SELECT klasse_identity.write_school(p_target_member) IS NOT NULL
   AND p_changed_at>=statement_timestamp() AND p_changed_at<=clock_timestamp()
   AND EXISTS(SELECT 1 FROM affected)
   AND NOT EXISTS(SELECT 1 FROM affected a WHERE NOT klasse_identity.can_delegate(p_target_member,a.role_code,NULL))
   AND NOT EXISTS(SELECT 1 FROM klasse_identity.assignments a
     WHERE a.membership_id=p_target_member AND a.revoked_at IS NULL AND a.superseded_at IS NULL
       AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp()))
   AND NOT EXISTS(SELECT 1 FROM klasse_identity.delegations d
     WHERE d.membership_id=p_target_member AND d.revoked_at IS NULL AND d.valid_until>clock_timestamp())
$$;

-- Recovery permission is explicit delegation over every role removed by the
-- suspension event. It cannot recreate any assignment or delegation.
CREATE FUNCTION klasse_identity.can_reactivate(p_target_member uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 WITH suspended AS MATERIALIZED (
   SELECT st.suspended_at FROM klasse_identity.membership_state st
   WHERE st.membership_id=p_target_member AND st.state='suspended'
     AND EXISTS(SELECT 1 FROM klasse_identity.authority_events e
       WHERE e.membership_id=st.membership_id AND e.action='suspend' AND e.transitioned_at=st.suspended_at)
 ), affected AS MATERIALIZED (
   SELECT a.role_code FROM klasse_identity.assignments a JOIN suspended s ON a.revoked_at=s.suspended_at
     WHERE a.membership_id=p_target_member AND a.superseded_at IS NULL
   UNION
   SELECT d.role_code FROM klasse_identity.delegations d JOIN suspended s ON d.revoked_at=s.suspended_at
     WHERE d.membership_id=p_target_member
 )
 SELECT klasse_identity.write_school(p_target_member) IS NOT NULL
 AND EXISTS(SELECT 1 FROM affected)
 AND NOT EXISTS(SELECT 1 FROM affected a WHERE NOT klasse_identity.can_delegate(p_target_member,a.role_code,NULL))
 -- Include expired/future grants too: recovery cannot resurrect any row.
 AND NOT EXISTS(SELECT 1 FROM klasse_identity.assignments a WHERE a.membership_id=p_target_member AND a.revoked_at IS NULL AND a.superseded_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM klasse_identity.delegations d WHERE d.membership_id=p_target_member AND d.revoked_at IS NULL)
$$;

-- Serializes authority changes in a school; business mutations must evaluate
-- authority inside their own transaction at eventual domain cutover.
CREATE FUNCTION klasse_identity.change_authority(p_school uuid,p_target uuid,p_action text,
 p_role text,p_assignment uuid,p_operation uuid,p_reason text,p_until timestamptz DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor_member uuid; target_member uuid; result_id uuid; previous klasse_identity.authority_events%ROWTYPE;
 checked_at timestamptz; replaced_id uuid;
BEGIN
 IF p_operation IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 5 AND 500
 OR p_school IS NULL OR p_target IS NULL OR p_action IS NULL OR p_action NOT IN ('assign','revoke','suspend','close','reactivate')
 OR (p_action='assign' AND (p_role IS NULL OR p_assignment IS NOT NULL OR p_until IS NULL))
 OR (p_action='revoke' AND (p_role IS NULL OR p_assignment IS NULL OR p_until IS NOT NULL))
 OR (p_action IN ('suspend','close','reactivate') AND (p_role IS NOT NULL OR p_assignment IS NOT NULL OR p_until IS NOT NULL))
 THEN RAISE EXCEPTION 'IDENTITY_INVALID_COMMAND' USING ERRCODE='22023'; END IF;
 -- Deny strangers before taking a school-wide lock.
 IF p_target=klasse_identity.actor_uid() OR klasse_identity.live_member(p_school) IS NULL
 THEN RAISE EXCEPTION 'IDENTITY_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:'||p_school::text,0));
 actor_member:=klasse_identity.live_member(p_school);
 IF actor_member IS NULL THEN RAISE EXCEPTION 'IDENTITY_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
 target_member:=klasse_identity.lock_members(p_school,p_target);
 IF target_member IS NULL THEN RAISE EXCEPTION 'IDENTITY_TARGET_DENIED' USING ERRCODE='42501'; END IF;
 actor_member:=klasse_identity.live_member(p_school);
 IF actor_member IS NULL THEN RAISE EXCEPTION 'IDENTITY_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
 checked_at:=clock_timestamp();
 SELECT * INTO previous FROM klasse_identity.authority_events WHERE operation_id=p_operation;
 IF FOUND THEN
   IF previous.actor_id<>klasse_identity.actor_uid() OR previous.school_id<>p_school OR previous.membership_id<>target_member OR previous.action<>p_action
   OR previous.reason<>p_reason OR (p_action='assign' AND NOT EXISTS(SELECT 1 FROM klasse_identity.assignments a WHERE a.id=previous.assignment_id AND a.role_code=p_role AND a.valid_until IS NOT DISTINCT FROM p_until))
   OR (p_action='revoke' AND (previous.assignment_id IS DISTINCT FROM p_assignment OR NOT EXISTS(SELECT 1 FROM klasse_identity.assignments a WHERE a.id=p_assignment AND a.role_code=p_role)))
   THEN RAISE EXCEPTION 'IDENTITY_IDEMPOTENCY_CONFLICT' USING ERRCODE='22023'; END IF;
   RETURN previous.assignment_id;
 END IF;
 IF p_action='reactivate' THEN
   IF NOT klasse_identity.can_reactivate(target_member) THEN
     RAISE EXCEPTION 'IDENTITY_REACTIVATION_DENIED' USING ERRCODE='42501'; END IF;
 ELSIF p_action IN ('suspend','close') THEN
   IF NOT EXISTS(SELECT 1 FROM klasse_identity.assignments WHERE membership_id=target_member AND revoked_at IS NULL AND superseded_at IS NULL)
   AND NOT EXISTS(SELECT 1 FROM klasse_identity.delegations WHERE membership_id=target_member AND revoked_at IS NULL)
   THEN RAISE EXCEPTION 'IDENTITY_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
   IF EXISTS(
     SELECT 1 FROM (
       SELECT a.role_code FROM klasse_identity.assignments a WHERE a.membership_id=target_member AND a.revoked_at IS NULL AND a.superseded_at IS NULL
       UNION SELECT d.role_code FROM klasse_identity.delegations d WHERE d.membership_id=target_member AND d.revoked_at IS NULL
     ) affected WHERE NOT EXISTS(SELECT 1 FROM klasse_identity.delegations d WHERE d.membership_id=actor_member AND d.role_code=affected.role_code AND d.revoked_at IS NULL AND d.valid_from<=checked_at AND d.valid_until>checked_at)
   ) THEN RAISE EXCEPTION 'IDENTITY_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
 ELSE
   IF NOT EXISTS(SELECT 1 FROM klasse_identity.delegations d WHERE d.membership_id=actor_member AND d.role_code=p_role AND d.revoked_at IS NULL AND d.valid_from<=checked_at AND d.valid_until>checked_at
    AND (p_action='revoke' OR (p_until>checked_at AND p_until<=d.valid_until)))
   THEN RAISE EXCEPTION 'IDENTITY_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_action='assign' THEN
   IF NOT EXISTS(SELECT 1 FROM klasse_identity.membership_state WHERE membership_id=target_member AND state='active') THEN RAISE EXCEPTION 'IDENTITY_TARGET_INACTIVE'; END IF;
   -- Expired grants are superseded below; an active duplicate is a domain
   -- conflict, not a raw unique-index violation from the partial index.
   IF EXISTS(SELECT 1 FROM klasse_identity.assignments
     WHERE membership_id=target_member AND role_code=p_role
       AND revoked_at IS NULL AND superseded_at IS NULL
       AND (valid_until IS NULL OR valid_until>checked_at))
   THEN RAISE EXCEPTION 'IDENTITY_ASSIGNMENT_ALREADY_ACTIVE' USING ERRCODE='22023'; END IF;
   UPDATE klasse_identity.assignments SET superseded_at=checked_at
    WHERE membership_id=target_member AND role_code=p_role AND revoked_at IS NULL AND superseded_at IS NULL AND valid_until<=checked_at
    RETURNING id INTO replaced_id;
   INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,valid_from,valid_until,created_by,operation_id)
    SELECT target_member,r.code,r.scope_kind,checked_at,p_until,klasse_identity.actor_uid(),p_operation FROM klasse_identity.roles r WHERE r.code=p_role RETURNING id INTO result_id;
   IF result_id IS NULL THEN RAISE EXCEPTION 'IDENTITY_UNKNOWN_ROLE'; END IF;
 ELSIF p_action='revoke' THEN
   UPDATE klasse_identity.assignments SET revoked_at=checked_at WHERE id=p_assignment AND membership_id=target_member AND role_code=p_role AND revoked_at IS NULL AND superseded_at IS NULL RETURNING id INTO result_id;
   IF result_id IS NULL THEN RAISE EXCEPTION 'IDENTITY_ASSIGNMENT_NOT_FOUND'; END IF;
 ELSIF p_action='reactivate' THEN
   UPDATE klasse_identity.membership_state SET state='active',changed_at=checked_at,
     session_valid_after=checked_at,legacy_blocked=true WHERE membership_id=target_member AND state='suspended';
   IF NOT FOUND THEN RAISE EXCEPTION 'IDENTITY_REACTIVATION_DENIED' USING ERRCODE='42501'; END IF;
 ELSE
   UPDATE klasse_identity.assignments SET revoked_at=checked_at WHERE membership_id=target_member AND revoked_at IS NULL AND superseded_at IS NULL;
   UPDATE klasse_identity.delegations SET revoked_at=checked_at WHERE membership_id=target_member AND revoked_at IS NULL;
   -- If a delegation expired during a multi-row update, RLS may have
   -- excluded rows. Roll back rather than retain partially revoked grants.
   IF EXISTS(SELECT 1 FROM klasse_identity.assignments WHERE membership_id=target_member AND revoked_at IS NULL AND superseded_at IS NULL)
   OR EXISTS(SELECT 1 FROM klasse_identity.delegations WHERE membership_id=target_member AND revoked_at IS NULL)
   THEN RAISE EXCEPTION 'IDENTITY_REVOCATION_INCOMPLETE' USING ERRCODE='42501'; END IF;
   UPDATE klasse_identity.membership_state SET state=CASE WHEN p_action='close' THEN 'closed' ELSE 'suspended' END,changed_at=checked_at,
     suspended_at=checked_at,session_valid_after=checked_at,legacy_blocked=true
     WHERE membership_id=target_member AND state='active';
   IF NOT FOUND THEN RAISE EXCEPTION 'IDENTITY_TARGET_INACTIVE'; END IF;
 END IF;
 INSERT INTO klasse_identity.authority_events(school_id,actor_id,membership_id,action,assignment_id,operation_id,reason,replaced_assignment_id,transitioned_at)
 VALUES(p_school,klasse_identity.actor_uid(),target_member,p_action,result_id,p_operation,p_reason,replaced_id,
   CASE WHEN p_action IN ('suspend','close','reactivate') THEN checked_at END);
 RETURN result_id;
END $$;
CREATE FUNCTION public.klasse_identity_change(p_school uuid,p_target uuid,p_action text,p_role text,p_assignment uuid,p_operation uuid,p_reason text,p_until timestamptz DEFAULT NULL)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_identity.change_authority(p_school,p_target,p_action,p_role,p_assignment,p_operation,p_reason,p_until)
$$;

-- Authenticated lifecycle entry point: UUID target, explicit reason and retry ID;
-- never accepts an actor ID, legacy role or an authority snapshot to restore.
CREATE FUNCTION public.klasse_identity_lifecycle(p_school uuid,p_target uuid,p_action text,p_operation uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('suspend','close','reactivate') THEN
   RAISE EXCEPTION 'IDENTITY_INVALID_COMMAND' USING ERRCODE='22023'; END IF;
 PERFORM klasse_identity.change_authority(p_school,p_target,p_action,NULL,NULL,p_operation,p_reason,NULL);
 RETURN jsonb_build_object('user_id',p_target,'school_id',p_school,'action',p_action,
   'authority_restored',false,'reauthentication_required',p_action='reactivate');
END $$;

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
-- No DML over business tables, catalogs, delegation creation or historical deletion.
GRANT SELECT ON klasse_identity.roles,klasse_identity.membership_state,klasse_identity.assignments,klasse_identity.delegations,klasse_identity.authority_events TO klasse_identity_executor;
GRANT INSERT (membership_id,role_code,scope_kind,valid_from,valid_until,created_by,operation_id) ON klasse_identity.assignments TO klasse_identity_executor;
GRANT INSERT (school_id,actor_id,membership_id,action,assignment_id,operation_id,reason,replaced_assignment_id,transitioned_at) ON klasse_identity.authority_events TO klasse_identity_executor;
GRANT UPDATE (revoked_at,superseded_at) ON klasse_identity.assignments TO klasse_identity_executor;
GRANT UPDATE (revoked_at) ON klasse_identity.delegations TO klasse_identity_executor;
GRANT UPDATE (state,changed_at,suspended_at,session_valid_after,legacy_blocked) ON klasse_identity.membership_state TO klasse_identity_executor;
GRANT USAGE ON SEQUENCE klasse_identity.authority_events_id_seq TO klasse_identity_executor;
GRANT EXECUTE ON FUNCTION klasse_identity.actor_uid(),klasse_identity.live_member(uuid),klasse_identity.lock_members(uuid,uuid),klasse_identity.write_school(uuid),klasse_identity.can_delegate(uuid,text,timestamptz) TO klasse_identity_executor;
GRANT EXECUTE ON FUNCTION klasse_identity.can_finish_suspension(uuid,timestamptz) TO klasse_identity_executor;
GRANT EXECUTE ON FUNCTION klasse_identity.can_reactivate(uuid) TO klasse_identity_executor;
CREATE POLICY executor_roles_read ON klasse_identity.roles FOR SELECT TO klasse_identity_executor USING(true);
CREATE POLICY executor_memberships_read ON klasse_identity.membership_state FOR SELECT TO klasse_identity_executor USING(true);
CREATE POLICY executor_assignments_read ON klasse_identity.assignments FOR SELECT TO klasse_identity_executor USING(true);
CREATE POLICY executor_delegations_read ON klasse_identity.delegations FOR SELECT TO klasse_identity_executor USING(true);
CREATE POLICY executor_events_read ON klasse_identity.authority_events FOR SELECT TO klasse_identity_executor USING(true);
CREATE POLICY executor_assignments_insert ON klasse_identity.assignments FOR INSERT TO klasse_identity_executor
 WITH CHECK(created_by=klasse_identity.actor_uid() AND valid_until IS NOT NULL
 AND klasse_identity.can_delegate(membership_id,role_code,valid_until)
 AND EXISTS(SELECT 1 FROM klasse_identity.membership_state st WHERE st.membership_id=assignments.membership_id AND st.state='active')
 AND revoked_at IS NULL AND superseded_at IS NULL);
CREATE POLICY executor_assignments_update ON klasse_identity.assignments FOR UPDATE TO klasse_identity_executor
 USING(revoked_at IS NULL AND superseded_at IS NULL AND klasse_identity.can_delegate(membership_id,role_code,NULL))
 WITH CHECK(klasse_identity.can_delegate(membership_id,role_code,NULL) AND (revoked_at IS NOT NULL OR superseded_at IS NOT NULL));
CREATE POLICY executor_delegations_revoke ON klasse_identity.delegations FOR UPDATE TO klasse_identity_executor
 USING(revoked_at IS NULL AND klasse_identity.can_delegate(membership_id,role_code,NULL))
 WITH CHECK(klasse_identity.can_delegate(membership_id,role_code,NULL) AND revoked_at IS NOT NULL);
CREATE POLICY executor_memberships_suspend ON klasse_identity.membership_state FOR UPDATE TO klasse_identity_executor
 USING(klasse_identity.write_school(membership_id) IS NOT NULL AND
   (state='active' OR (state='suspended' AND klasse_identity.can_reactivate(membership_id))))
 WITH CHECK(legacy_blocked AND session_valid_after=changed_at AND
   ((state IN ('suspended','closed') AND suspended_at=changed_at AND klasse_identity.can_finish_suspension(membership_id,changed_at))
   OR (state='active' AND klasse_identity.can_reactivate(membership_id))));
CREATE POLICY executor_events_append ON klasse_identity.authority_events FOR INSERT TO klasse_identity_executor
 WITH CHECK(actor_id=klasse_identity.actor_uid() AND school_id=klasse_identity.write_school(membership_id));
GRANT CREATE ON SCHEMA klasse_identity TO klasse_identity_executor;
ALTER FUNCTION klasse_identity.change_authority(uuid,uuid,text,text,uuid,uuid,text,timestamptz) OWNER TO klasse_identity_executor;
REVOKE CREATE ON SCHEMA klasse_identity FROM klasse_identity_executor;
-- The public SECURITY DEFINER wrappers run as the installer. Granting EXECUTE
-- to the owner is a no-op, so the executor must grant it after the ownership
-- transfer. The installer still has temporary SET on the executor here; API
-- principals receive only the public wrapper grants below.
DO $$ DECLARE installer name := current_user; BEGIN
 EXECUTE 'SET LOCAL ROLE klasse_identity_executor';
 EXECUTE format('GRANT EXECUTE ON FUNCTION klasse_identity.change_authority(uuid,uuid,text,text,uuid,uuid,text,timestamptz) TO %I',installer);
 EXECUTE 'RESET ROLE';
END $$;
DO $$ BEGIN
 EXECUTE format('GRANT klasse_identity_executor TO %I WITH SET FALSE, INHERIT FALSE',current_user);
END $$;
REVOKE ALL ON FUNCTION public.klasse_identity_preview(uuid,text,uuid,uuid),public.klasse_identity_change(uuid,uuid,text,text,uuid,uuid,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_preview(uuid,text,uuid,uuid),public.klasse_identity_change(uuid,uuid,text,text,uuid,uuid,text,timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.klasse_identity_preview_batch(uuid,text[],uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_preview_batch(uuid,text[],uuid,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.klasse_identity_lifecycle(uuid,uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_lifecycle(uuid,uuid,text,uuid,text) TO authenticated;
COMMIT;
