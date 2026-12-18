-- Candidate only: self-service area discovery; never a route or resource grant.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regprocedure('klasse_identity.change_authority_scoped(uuid,uuid,text,text,uuid,uuid,text,timestamptz,text,uuid)') IS NULL
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('klasse_identity.decide_batch_context(uuid,text[],uuid,uuid,uuid,boolean)'))
 IS DISTINCT FROM '320469d3dea6c628445be9199a63d819'
 OR (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=to_regprocedure('klasse_identity.decide_batch_context(uuid,text[],uuid,uuid,uuid,boolean)'))
 IS DISTINCT FROM current_user
 THEN RAISE EXCEPTION 'IDENTITY_AREAS_REQUIRES_CANONICAL_FOUNDATION'; END IF;
END $$;

-- One area per canonical role, stored alongside the existing role/capability
-- catalogue. No second grants table; no JWT/legacy role projection.
ALTER TABLE klasse_identity.roles ADD COLUMN workspace_area text;
UPDATE klasse_identity.roles SET workspace_area=CASE code
 WHEN 'director_general' THEN 'direccao'
 WHEN 'director_pedagogical' THEN 'pedagogico'
 WHEN 'secretary' THEN 'secretaria'
 WHEN 'finance' THEN 'financeiro'
 WHEN 'teacher' THEN 'docencia'
 WHEN 'class_director' THEN 'docencia'
 END;
-- Future roles require an explicit area or an explicit catalogue revision.
ALTER TABLE klasse_identity.roles ALTER COLUMN workspace_area SET NOT NULL;
ALTER TABLE klasse_identity.roles ADD CONSTRAINT identity_role_workspace_area_check
 CHECK(workspace_area IN ('docencia','secretaria','pedagogico','financeiro','direccao'));

-- Private shared predicate. Its callers resolve the current authenticated
-- membership once; no API principal receives access to this helper.
CREATE FUNCTION klasse_identity.active_roles_context(p_member uuid,p_school uuid,p_polo uuid,p_turma uuid,p_td uuid,p_explicit boolean)
RETURNS TABLE(role_code text,scope_kind text) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT DISTINCT a.role_code,a.scope_kind FROM klasse_identity.assignments a
 WHERE a.membership_id=p_member AND a.revoked_at IS NULL AND a.superseded_at IS NULL
 AND CASE WHEN p_explicit THEN klasse_identity.assignment_geography_matches(a.school_id,a.geographic_scope,a.polo_id,p_school,p_polo,p_turma,p_td)
          WHEN p_explicit IS FALSE THEN a.geographic_scope='unclassified' ELSE false END
 AND a.valid_from<=statement_timestamp() AND (a.valid_until IS NULL OR a.valid_until>statement_timestamp())
$$;
REVOKE ALL ON FUNCTION klasse_identity.active_roles_context(uuid,uuid,uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_identity.decide_batch_context(p_school uuid,p_capabilities text[],p_turma uuid,p_td uuid,p_polo uuid,p_explicit boolean)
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
     SELECT * FROM klasse_identity.active_roles_context(member,p_school,p_polo,p_turma,p_td,p_explicit)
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
     'authoritative',false) || CASE WHEN p_explicit THEN jsonb_build_object('polo_id',p_polo) ELSE '{}'::jsonb END ORDER BY r.ordinal)
   FROM unnest(p_capabilities) WITH ORDINALITY AS r(capability,ordinal)
   LEFT JOIN klasse_identity.capabilities c ON c.code=r.capability
   LEFT JOIN klasse_identity.domain_transition dt ON member IS NOT NULL AND dt.school_id=p_school AND dt.domain=c.domain AND dt.mode IN ('shadow','legacy')
   LEFT JOIN granted g ON g.capability=r.capability
 );
END $$;
-- A navigation area is a workspace candidate, not a resource permission.
-- A teacher can have a workspace even before having assigned classes.
-- No domain is promoted from legacy to shadow; only role capabilities whose
-- domain is already in shadow can contribute to this diagnostic projection.
CREATE FUNCTION klasse_identity.my_areas(p_school uuid,p_polo uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE member uuid; areas jsonb;
BEGIN
 member:=klasse_identity.live_member(p_school);
 IF member IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(q.workspace_area ORDER BY q.workspace_area),'[]'::jsonb) INTO areas
 FROM (
   SELECT DISTINCT r.workspace_area
   FROM klasse_identity.active_roles_context(member,p_school,p_polo,NULL,NULL,true) a
   JOIN klasse_identity.roles r ON r.code=a.role_code AND r.scope_kind=a.scope_kind
   WHERE EXISTS(
     SELECT 1 FROM klasse_identity.role_capabilities rc
     JOIN klasse_identity.capabilities c ON c.code=rc.capability
     JOIN klasse_identity.domain_transition dt ON dt.school_id=p_school AND dt.domain=c.domain AND dt.mode='shadow'
     WHERE rc.role_code=a.role_code
   )
 ) q;
 RETURN jsonb_build_object('version',1,'subject_id',auth.uid(),'school_id',p_school,
   'polo_id',p_polo,'areas',areas,'mode','shadow','authoritative',false);
END $$;
-- Same hardened wrapper pattern as Identity Core. No actor parameter and
-- both geographic arguments must be explicit (NULL polo = organization only).
CREATE FUNCTION public.minhas_areas(p_school uuid,p_polo uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_identity.my_areas(p_school,p_polo)
$$;
REVOKE ALL ON FUNCTION klasse_identity.my_areas(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.minhas_areas(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.minhas_areas(uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
