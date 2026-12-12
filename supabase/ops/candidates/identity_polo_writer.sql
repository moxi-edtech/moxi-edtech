-- Candidate only: extend the canonical assignment writer and existing delegations.
-- No delegation creation by API principals, no domain cutover or backfill.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regprocedure('klasse_identity.decide_batch_context(uuid,text[],uuid,uuid,uuid,boolean)') IS NULL
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('klasse_identity.change_authority(uuid,uuid,text,text,uuid,uuid,text,timestamptz)'))
 IS DISTINCT FROM '5dd9fa7682d082aa5c0221a83bd846c8'
 OR (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=to_regprocedure('klasse_identity.change_authority(uuid,uuid,text,text,uuid,uuid,text,timestamptz)'))
 IS DISTINCT FROM 'klasse_identity_executor'
 THEN RAISE EXCEPTION 'IDENTITY_SCOPED_WRITER_REQUIRES_CANONICAL_FOUNDATION'; END IF;
END $$;
DROP INDEX klasse_identity.identity_assignment_unrevoked;
CREATE UNIQUE INDEX identity_assignment_unrevoked ON klasse_identity.assignments(membership_id,role_code,geographic_scope,polo_id)
 NULLS NOT DISTINCT WHERE revoked_at IS NULL AND superseded_at IS NULL;
ALTER TABLE klasse_identity.delegations
 ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN school_id uuid,
 ADD COLUMN geographic_scope text NOT NULL DEFAULT 'unclassified',
 ADD COLUMN polo_id uuid,
 ADD CONSTRAINT identity_delegation_geography_check CHECK (
 (geographic_scope='unclassified' AND school_id IS NULL AND polo_id IS NULL)
 OR (geographic_scope='organization' AND school_id IS NOT NULL AND polo_id IS NULL)
 OR (geographic_scope='polo' AND school_id IS NOT NULL AND polo_id IS NOT NULL
     AND role_code NOT IN ('director_general','director_pedagogical'))),
 ADD CONSTRAINT identity_delegation_membership_school_fk FOREIGN KEY(membership_id,school_id)
 REFERENCES public.escola_users(id,escola_id) ON DELETE RESTRICT,
 ADD CONSTRAINT identity_delegation_polo_fk FOREIGN KEY(school_id,polo_id)
 REFERENCES public.escola_polos(escola_id,id) ON DELETE RESTRICT;
ALTER TABLE klasse_identity.delegations DROP CONSTRAINT delegations_pkey;
ALTER TABLE klasse_identity.delegations ADD PRIMARY KEY(id);
CREATE UNIQUE INDEX identity_delegation_scope_key ON klasse_identity.delegations(membership_id,role_code,geographic_scope,polo_id) NULLS NOT DISTINCT;

-- No grant comes from the actor's assigned business role. Only the existing
-- delegation relation authorizes assignment, with an explicit scope and expiry.
-- Organization delegation is an administrative grant (not a business role).
-- Legacy delegation cannot authorize classified grants; scoped delegation
-- cannot authorize an organization grant or a whole-membership lifecycle.
CREATE FUNCTION klasse_identity.can_delegate_scoped(p_target_member uuid,p_role text,p_until timestamptz,
 p_geography text,p_polo uuid,p_whole boolean)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(
  SELECT 1 FROM klasse_identity.delegations d
  WHERE d.membership_id=klasse_identity.live_member(klasse_identity.write_school(p_target_member))
   AND d.role_code=p_role AND d.revoked_at IS NULL
   AND d.valid_from<=clock_timestamp() AND d.valid_until>clock_timestamp()
   AND (p_until IS NULL OR (p_until>clock_timestamp() AND p_until<=d.valid_until))
   AND CASE WHEN p_geography='unclassified' THEN d.geographic_scope='unclassified' AND p_polo IS NULL
    WHEN p_geography='organization' THEN d.geographic_scope='organization' AND p_polo IS NULL
    WHEN p_geography='polo' AND p_polo IS NOT NULL THEN
      d.geographic_scope='organization' OR (NOT p_whole AND d.geographic_scope='polo' AND d.polo_id=p_polo
       AND EXISTS(SELECT 1 FROM public.escola_user_polos up JOIN public.escola_polos po
        ON po.escola_id=up.escola_id AND po.id=up.polo_id AND po.ativo IS TRUE
        WHERE up.escola_id=d.school_id AND up.user_id=auth.uid() AND up.polo_id=p_polo))
    ELSE false END
 )
$$;
-- Internal lock helper: no mutation privileges granted to the executor on
-- public tables. The installer-owned helper locks only verified context.
CREATE FUNCTION klasse_identity.lock_geographic_context(p_school uuid,p_target uuid,p_geography text,p_polo uuid,p_assign boolean)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE active_polo boolean;
BEGIN
 IF klasse_identity.live_member(p_school) IS NULL OR p_target=auth.uid() THEN RETURN false; END IF;
 IF p_geography IN ('unclassified','organization') THEN RETURN p_polo IS NULL; END IF;
 IF p_geography IS DISTINCT FROM 'polo' OR p_polo IS NULL THEN RETURN false; END IF;
 SELECT ativo INTO active_polo FROM public.escola_polos WHERE escola_id=p_school AND id=p_polo FOR SHARE;
 IF NOT FOUND OR (p_assign AND active_polo IS DISTINCT FROM true) THEN RETURN false; END IF;
 PERFORM 1 FROM public.escola_user_polos WHERE escola_id=p_school AND polo_id=p_polo
  AND user_id IN (auth.uid(),p_target) ORDER BY user_id FOR SHARE;
 RETURN NOT p_assign OR EXISTS(SELECT 1 FROM public.escola_user_polos
  WHERE escola_id=p_school AND polo_id=p_polo AND user_id=p_target);
END $$;
REVOKE ALL ON FUNCTION klasse_identity.can_delegate_scoped(uuid,text,timestamptz,text,uuid,boolean),
 klasse_identity.lock_geographic_context(uuid,uuid,text,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_identity.can_delegate_scoped(uuid,text,timestamptz,text,uuid,boolean),
 klasse_identity.lock_geographic_context(uuid,uuid,text,uuid,boolean) TO klasse_identity_executor;

-- The old helper remains for compatibility, but now only sees legacy delegation.
CREATE OR REPLACE FUNCTION klasse_identity.can_delegate(p_target_member uuid,p_role text,p_until timestamptz DEFAULT NULL)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_identity.can_delegate_scoped(p_target_member,p_role,p_until,'unclassified',NULL,false)
$$;

-- RLS independently verifies geography and expiry on every executor write.
GRANT INSERT(school_id,geographic_scope,polo_id) ON klasse_identity.assignments TO klasse_identity_executor;
CREATE FUNCTION klasse_identity.valid_assignment_target(p_member uuid,p_geography text,p_polo uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT klasse_identity.lock_geographic_context(m.escola_id,m.user_id,p_geography,p_polo,true)
 FROM public.escola_users m WHERE m.id=p_member AND m.escola_id=klasse_identity.write_school(p_member)),false)
$$;
REVOKE ALL ON FUNCTION klasse_identity.valid_assignment_target(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_identity.valid_assignment_target(uuid,text,uuid) TO klasse_identity_executor;
ALTER POLICY executor_assignments_insert ON klasse_identity.assignments WITH CHECK(
 created_by=klasse_identity.actor_uid() AND valid_until IS NOT NULL
 AND klasse_identity.can_delegate_scoped(membership_id,role_code,valid_until,geographic_scope,polo_id,false)
 AND EXISTS(SELECT 1 FROM klasse_identity.membership_state st WHERE st.membership_id=assignments.membership_id AND st.state='active')
 AND revoked_at IS NULL AND superseded_at IS NULL
 AND (geographic_scope='unclassified' OR school_id=klasse_identity.write_school(membership_id))
 AND klasse_identity.valid_assignment_target(membership_id,geographic_scope,polo_id));
ALTER POLICY executor_assignments_update ON klasse_identity.assignments
 USING(revoked_at IS NULL AND superseded_at IS NULL AND klasse_identity.can_delegate_scoped(membership_id,role_code,NULL,geographic_scope,polo_id,false))
 WITH CHECK(klasse_identity.can_delegate_scoped(membership_id,role_code,NULL,geographic_scope,polo_id,false)
 AND (revoked_at IS NOT NULL OR superseded_at IS NOT NULL));
-- A local delegation cannot revoke another delegation, even in its own polo.
ALTER POLICY executor_delegations_revoke ON klasse_identity.delegations
 USING(revoked_at IS NULL AND klasse_identity.can_delegate_scoped(membership_id,role_code,NULL,geographic_scope,polo_id,true))
 WITH CHECK(klasse_identity.can_delegate_scoped(membership_id,role_code,NULL,geographic_scope,polo_id,true) AND revoked_at IS NOT NULL);

CREATE OR REPLACE FUNCTION klasse_identity.can_finish_suspension(p_target_member uuid,p_changed_at timestamptz)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 WITH affected AS MATERIALIZED (
   SELECT a.role_code,a.geographic_scope,a.polo_id FROM klasse_identity.assignments a
   WHERE a.membership_id=p_target_member AND a.revoked_at=p_changed_at
     AND a.superseded_at IS NULL
   UNION
   SELECT d.role_code,d.geographic_scope,d.polo_id FROM klasse_identity.delegations d
   WHERE d.membership_id=p_target_member AND d.revoked_at=p_changed_at
 )
 SELECT klasse_identity.write_school(p_target_member) IS NOT NULL
   AND p_changed_at>=statement_timestamp() AND p_changed_at<=clock_timestamp()
   AND EXISTS(SELECT 1 FROM affected)
   AND NOT EXISTS(SELECT 1 FROM affected a WHERE NOT klasse_identity.can_delegate_scoped(p_target_member,a.role_code,NULL,a.geographic_scope,a.polo_id,true))
   AND NOT EXISTS(SELECT 1 FROM klasse_identity.assignments a
     WHERE a.membership_id=p_target_member AND a.revoked_at IS NULL AND a.superseded_at IS NULL
       AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp()))
   AND NOT EXISTS(SELECT 1 FROM klasse_identity.delegations d
     WHERE d.membership_id=p_target_member AND d.revoked_at IS NULL AND d.valid_until>clock_timestamp())
$$;
CREATE OR REPLACE FUNCTION klasse_identity.can_reactivate(p_target_member uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 WITH suspended AS MATERIALIZED (
   SELECT st.suspended_at FROM klasse_identity.membership_state st
   WHERE st.membership_id=p_target_member AND st.state='suspended'
     AND EXISTS(SELECT 1 FROM klasse_identity.authority_events e
       WHERE e.membership_id=st.membership_id AND e.action='suspend' AND e.transitioned_at=st.suspended_at)
 ), affected AS MATERIALIZED (
   SELECT a.role_code,a.geographic_scope,a.polo_id FROM klasse_identity.assignments a JOIN suspended s ON a.revoked_at=s.suspended_at
     WHERE a.membership_id=p_target_member AND a.superseded_at IS NULL
   UNION
   SELECT d.role_code,d.geographic_scope,d.polo_id FROM klasse_identity.delegations d JOIN suspended s ON d.revoked_at=s.suspended_at
     WHERE d.membership_id=p_target_member
 )
 SELECT klasse_identity.write_school(p_target_member) IS NOT NULL
 AND EXISTS(SELECT 1 FROM affected)
 AND NOT EXISTS(SELECT 1 FROM affected a WHERE NOT klasse_identity.can_delegate_scoped(p_target_member,a.role_code,NULL,a.geographic_scope,a.polo_id,true))
 -- Include expired/future grants too: recovery cannot resurrect any row.
 AND NOT EXISTS(SELECT 1 FROM klasse_identity.assignments a WHERE a.membership_id=p_target_member AND a.revoked_at IS NULL AND a.superseded_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM klasse_identity.delegations d WHERE d.membership_id=p_target_member AND d.revoked_at IS NULL)
$$;
CREATE FUNCTION klasse_identity.change_authority_scoped(p_school uuid,p_target uuid,p_action text,
 p_role text,p_assignment uuid,p_operation uuid,p_reason text,p_until timestamptz,p_geography text,p_polo uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor_member uuid; target_member uuid; result_id uuid; previous klasse_identity.authority_events%ROWTYPE;
 checked_at timestamptz; replaced_id uuid;
BEGIN
 IF p_geography IS NULL OR p_geography NOT IN ('unclassified','organization','polo')
 OR (p_geography='polo') IS DISTINCT FROM (p_polo IS NOT NULL)
 OR (p_action IN ('suspend','close','reactivate') AND p_geography<>'unclassified')
 OR (p_action='assign' AND NOT isfinite(p_until))
 OR (p_action IN ('assign','revoke') AND p_geography='organization'
     AND p_role NOT IN ('director_general','director_pedagogical'))
 OR (p_action IN ('assign','revoke') AND p_geography='polo'
     AND p_role IN ('director_general','director_pedagogical'))
 THEN RAISE EXCEPTION 'IDENTITY_INVALID_GEOGRAPHY' USING ERRCODE='22023'; END IF;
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
 -- Lock the canonical polo and membership links against concurrent removal.
 IF p_action IN ('assign','revoke') AND NOT klasse_identity.lock_geographic_context(
   p_school,p_target,p_geography,p_polo,p_action='assign')
 THEN RAISE EXCEPTION 'IDENTITY_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
 checked_at:=clock_timestamp();
 SELECT * INTO previous FROM klasse_identity.authority_events WHERE operation_id=p_operation;
 IF FOUND THEN
   IF previous.actor_id<>klasse_identity.actor_uid() OR previous.school_id<>p_school OR previous.membership_id<>target_member OR previous.action<>p_action
   OR previous.reason<>p_reason OR (p_action='assign' AND NOT EXISTS(SELECT 1 FROM klasse_identity.assignments a WHERE a.id=previous.assignment_id AND a.role_code=p_role AND a.geographic_scope=p_geography AND a.polo_id IS NOT DISTINCT FROM p_polo AND a.valid_until IS NOT DISTINCT FROM p_until))
   OR (p_action='revoke' AND (previous.assignment_id IS DISTINCT FROM p_assignment OR NOT EXISTS(SELECT 1 FROM klasse_identity.assignments a WHERE a.id=p_assignment AND a.role_code=p_role AND a.geographic_scope=p_geography AND a.polo_id IS NOT DISTINCT FROM p_polo)))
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
       SELECT a.role_code,a.geographic_scope,a.polo_id FROM klasse_identity.assignments a WHERE a.membership_id=target_member AND a.revoked_at IS NULL AND a.superseded_at IS NULL
       UNION SELECT d.role_code,d.geographic_scope,d.polo_id FROM klasse_identity.delegations d WHERE d.membership_id=target_member AND d.revoked_at IS NULL
     ) affected WHERE NOT klasse_identity.can_delegate_scoped(target_member,affected.role_code,NULL,affected.geographic_scope,affected.polo_id,true)
   ) THEN RAISE EXCEPTION 'IDENTITY_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
 ELSE
   IF NOT klasse_identity.can_delegate_scoped(target_member,p_role,p_until,p_geography,p_polo,false)
   THEN RAISE EXCEPTION 'IDENTITY_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_action='assign' THEN
   IF NOT EXISTS(SELECT 1 FROM klasse_identity.membership_state WHERE membership_id=target_member AND state='active') THEN RAISE EXCEPTION 'IDENTITY_TARGET_INACTIVE'; END IF;
   -- Expired grants are superseded below; an active duplicate is a domain
   -- conflict, not a raw unique-index violation from the partial index.
   IF EXISTS(SELECT 1 FROM klasse_identity.assignments
     WHERE membership_id=target_member AND role_code=p_role AND geographic_scope=p_geography AND polo_id IS NOT DISTINCT FROM p_polo
       AND revoked_at IS NULL AND superseded_at IS NULL
       AND (valid_until IS NULL OR valid_until>checked_at))
   THEN RAISE EXCEPTION 'IDENTITY_ASSIGNMENT_ALREADY_ACTIVE' USING ERRCODE='22023'; END IF;
   UPDATE klasse_identity.assignments SET superseded_at=checked_at
    WHERE membership_id=target_member AND role_code=p_role AND geographic_scope=p_geography AND polo_id IS NOT DISTINCT FROM p_polo AND revoked_at IS NULL AND superseded_at IS NULL AND valid_until<=checked_at
    RETURNING id INTO replaced_id;
   INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,valid_from,valid_until,created_by,operation_id,school_id,geographic_scope,polo_id)
    SELECT target_member,r.code,r.scope_kind,checked_at,p_until,klasse_identity.actor_uid(),p_operation,
      CASE WHEN p_geography='unclassified' THEN NULL ELSE p_school END,p_geography,p_polo FROM klasse_identity.roles r WHERE r.code=p_role RETURNING id INTO result_id;
   IF result_id IS NULL THEN RAISE EXCEPTION 'IDENTITY_UNKNOWN_ROLE'; END IF;
 ELSIF p_action='revoke' THEN
   UPDATE klasse_identity.assignments SET revoked_at=checked_at WHERE id=p_assignment AND membership_id=target_member AND role_code=p_role AND geographic_scope=p_geography AND polo_id IS NOT DISTINCT FROM p_polo AND revoked_at IS NULL AND superseded_at IS NULL RETURNING id INTO result_id;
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
-- Transfer only the new canonical implementation to the existing restricted
-- executor. Replace the old signature as a compatibility wrapper; no duplicate
-- writer implementation. Hosted installer requires temporary SET permission.
DO $$ BEGIN
 EXECUTE format('GRANT klasse_identity_executor TO %I WITH SET TRUE, INHERIT FALSE',current_user);
END $$;
GRANT CREATE ON SCHEMA klasse_identity TO klasse_identity_executor;
ALTER FUNCTION klasse_identity.change_authority_scoped(uuid,uuid,text,text,uuid,uuid,text,timestamptz,text,uuid) OWNER TO klasse_identity_executor;
DO $$ DECLARE installer name:=current_user; BEGIN
 EXECUTE 'SET LOCAL ROLE klasse_identity_executor';
 EXECUTE format('REVOKE ALL ON FUNCTION klasse_identity.change_authority_scoped(uuid,uuid,text,text,uuid,uuid,text,timestamptz,text,uuid) FROM PUBLIC,anon,authenticated,service_role');
 EXECUTE format('GRANT EXECUTE ON FUNCTION klasse_identity.change_authority_scoped(uuid,uuid,text,text,uuid,uuid,text,timestamptz,text,uuid) TO %I',installer);
 EXECUTE 'CREATE OR REPLACE FUNCTION klasse_identity.change_authority(p_school uuid,p_target uuid,p_action text,p_role text,p_assignment uuid,p_operation uuid,p_reason text,p_until timestamptz DEFAULT NULL)
 RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path='''' AS $body$
 SELECT klasse_identity.change_authority_scoped(p_school,p_target,p_action,p_role,p_assignment,p_operation,p_reason,p_until,''unclassified'',NULL)
 $body$';
 EXECUTE 'RESET ROLE';
 EXECUTE format('GRANT klasse_identity_executor TO %I WITH SET FALSE, INHERIT FALSE',installer);
END $$;
REVOKE CREATE ON SCHEMA klasse_identity FROM klasse_identity_executor;
CREATE FUNCTION public.klasse_identity_change_scoped(p_school uuid,p_target uuid,p_action text,p_role text,
 p_assignment uuid,p_operation uuid,p_reason text,p_until timestamptz,p_geography text,p_polo uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('assign','revoke') OR p_geography IS NULL OR p_geography NOT IN ('organization','polo')
 THEN RAISE EXCEPTION 'IDENTITY_INVALID_GEOGRAPHY' USING ERRCODE='22023'; END IF;
 RETURN klasse_identity.change_authority_scoped(p_school,p_target,p_action,p_role,p_assignment,p_operation,p_reason,p_until,p_geography,p_polo);
END $$;
REVOKE ALL ON FUNCTION public.klasse_identity_change_scoped(uuid,uuid,text,text,uuid,uuid,text,timestamptz,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_change_scoped(uuid,uuid,text,text,uuid,uuid,text,timestamptz,text,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
