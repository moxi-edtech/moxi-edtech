-- Install after identity_admin_read and the reviewed role cutover candidates.
-- No school is opted in by this candidate. Do not enable until business and
-- transport authorization parity is proven. No password, Auth, or academic writes.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE klasse_identity.domain_transition DROP CONSTRAINT domain_transition_mode_check;
ALTER TABLE klasse_identity.domain_transition ADD CONSTRAINT domain_transition_mode_check CHECK(
 (domain='identity_admin' AND mode IN ('legacy','platform_read_only','read_only')) OR
 (domain='teaching_access' AND mode IN ('legacy','shadow','enforced')) OR
 (domain NOT IN ('identity_admin','teaching_access') AND mode IN ('legacy','shadow')));

CREATE FUNCTION klasse_identity.teaching_controls_member(p_school uuid,p_target uuid,p_portal text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE member uuid;
BEGIN
 IF auth.uid() IS NULL OR auth.uid()=p_target OR p_portal NOT IN ('operacoes','admin')
 OR klasse_identity.admin_scope(p_school,p_portal) IS NULL
 OR NOT EXISTS(SELECT 1 FROM klasse_identity.domain_transition d WHERE d.school_id=p_school AND d.domain='teaching_access' AND d.mode='enforced')
 THEN RETURN NULL; END IF;
 SELECT m.id INTO member FROM public.escola_users m
 JOIN klasse_identity.membership_state st ON st.membership_id=m.id AND st.state='active' AND NOT st.legacy_blocked
 JOIN public.profiles p ON p.user_id=m.user_id AND p.deleted_at IS NULL
 WHERE m.escola_id=p_school AND m.user_id=p_target AND m.tenant_type='k12'
 AND m.papel NOT IN ('aluno','encarregado')
 AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_school AND s.user_id=p_target);
 RETURN member;
END $$;
REVOKE ALL ON FUNCTION klasse_identity.teaching_controls_member(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.klasse_identity_teaching_controls(p_school uuid,p_target uuid,p_portal text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE member uuid; actor_member uuid;
BEGIN
 member:=klasse_identity.teaching_controls_member(p_school,p_target,p_portal);
 IF member IS NULL THEN RETURN jsonb_build_object('available',false,'roles','[]'::jsonb); END IF;
 actor_member:=klasse_identity.live_member(p_school);
 RETURN jsonb_build_object('available',true,'roles',coalesce((
 SELECT jsonb_agg(jsonb_build_object('role',r.code,'assignment_id',a.id,
 'state',CASE WHEN a.revoked_at IS NOT NULL THEN 'suspended'
 WHEN a.valid_until<=statement_timestamp() OR a.superseded_at IS NOT NULL THEN 'expired'
 WHEN a.valid_from>statement_timestamp() THEN 'scheduled' ELSE 'active' END,
 'until',a.valid_until,'max_until',d.valid_until) ORDER BY r.code)
 FROM klasse_identity.roles r
 JOIN klasse_identity.delegations d ON d.membership_id=actor_member AND d.role_code=r.code
 AND d.revoked_at IS NULL AND d.valid_from<=statement_timestamp() AND d.valid_until>statement_timestamp()
 JOIN LATERAL (SELECT x.* FROM klasse_identity.assignments x WHERE x.membership_id=member AND x.role_code=r.code
 ORDER BY (x.revoked_at IS NULL AND x.superseded_at IS NULL AND (x.valid_until IS NULL OR x.valid_until>statement_timestamp())) DESC,x.valid_from DESC,x.id LIMIT 1) a ON true
 WHERE r.code IN ('teacher','class_director')
 ),'[]'::jsonb));
END $$;

-- Concurrency and retries share the canonical identity school lock. The
-- existing restricted executor independently checks actor and delegation.
-- "Reactivate" means a new explicit finite grant, never restore old records.
CREATE FUNCTION public.klasse_identity_teaching_change(p_school uuid,p_target uuid,p_portal text,p_role text,p_action text,
 p_expected uuid,p_operation uuid,p_reason text,p_until timestamptz DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE member uuid; latest klasse_identity.assignments%ROWTYPE; previous klasse_identity.authority_events%ROWTYPE; canonical_action text;
BEGIN
 IF p_role IS NULL OR p_role NOT IN ('teacher','class_director') OR p_action IS NULL OR p_action NOT IN ('suspend','reactivate')
 OR p_expected IS NULL OR p_operation IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 5 AND 500
 OR (p_action='suspend' AND p_until IS NOT NULL) OR (p_action='reactivate' AND (p_until IS NULL OR NOT isfinite(p_until)))
 THEN RAISE EXCEPTION 'IDENTITY_INVALID_COMMAND' USING ERRCODE='22023'; END IF;
 IF klasse_identity.teaching_controls_member(p_school,p_target,p_portal) IS NULL
 THEN RAISE EXCEPTION 'IDENTITY_ROLE_CONTROL_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:'||p_school::text,0));
 member:=klasse_identity.teaching_controls_member(p_school,p_target,p_portal);
 IF member IS NULL OR NOT klasse_identity.can_delegate(member,p_role,NULL)
 THEN RAISE EXCEPTION 'IDENTITY_ROLE_CONTROL_DENIED' USING ERRCODE='42501'; END IF;
 canonical_action:=CASE WHEN p_action='suspend' THEN 'revoke' ELSE 'assign' END;
 -- Bind the observed assignment to the retry payload as part of the reason.
 -- Keep the user-visible reason and the exact predecessor in the audit event.
 IF length(p_reason)>450 THEN RAISE EXCEPTION 'IDENTITY_INVALID_COMMAND' USING ERRCODE='22023'; END IF;
 SELECT * INTO previous FROM klasse_identity.authority_events WHERE operation_id=p_operation;
 IF FOUND THEN
   RETURN klasse_identity.change_authority(p_school,p_target,canonical_action,p_role,
     CASE WHEN p_action='suspend' THEN p_expected ELSE NULL END,p_operation,p_reason||' ['||p_expected::text||']',p_until);
 END IF;
 SELECT x.* INTO latest FROM klasse_identity.assignments x WHERE x.membership_id=member AND x.role_code=p_role
 ORDER BY (x.revoked_at IS NULL AND x.superseded_at IS NULL AND (x.valid_until IS NULL OR x.valid_until>clock_timestamp())) DESC,x.valid_from DESC,x.id LIMIT 1;
 IF latest.id IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'IDENTITY_ROLE_CHANGED' USING ERRCODE='PT409'; END IF;
 IF p_action='suspend' THEN
   IF latest.revoked_at IS NOT NULL OR latest.superseded_at IS NOT NULL OR latest.valid_until<=clock_timestamp()
   THEN RAISE EXCEPTION 'IDENTITY_ROLE_CHANGED' USING ERRCODE='PT409'; END IF;
 ELSE
   IF latest.revoked_at IS NULL AND latest.superseded_at IS NULL AND (latest.valid_until IS NULL OR latest.valid_until>clock_timestamp())
   THEN RAISE EXCEPTION 'IDENTITY_ROLE_CHANGED' USING ERRCODE='PT409'; END IF;
 END IF;
 RETURN klasse_identity.change_authority(p_school,p_target,canonical_action,p_role,
   CASE WHEN p_action='suspend' THEN p_expected ELSE NULL END,p_operation,p_reason||' ['||p_expected::text||']',p_until);
END $$;
REVOKE ALL ON FUNCTION public.klasse_identity_teaching_controls(uuid,uuid,text),public.klasse_identity_teaching_change(uuid,uuid,text,text,text,uuid,uuid,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_teaching_controls(uuid,uuid,text),public.klasse_identity_teaching_change(uuid,uuid,text,text,text,uuid,uuid,text,timestamptz) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
