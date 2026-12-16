-- Candidate only: geographic dimension of the existing Identity Core.
-- No backfill, domain cutover, scoped writer or production activation.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('public.escola_polos') IS NULL
 OR to_regclass('public.escola_user_polos') IS NULL
 OR to_regclass('public.escola_turma_polos') IS NULL
 OR to_regprocedure('klasse_identity.decide_batch(uuid,text[],uuid,uuid)') IS NULL
 OR to_regclass('klasse_identity.identity_assignment_unrevoked') IS NULL
 OR (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=to_regprocedure('klasse_identity.decide_batch(uuid,text[],uuid,uuid)'))
    IS DISTINCT FROM current_user
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('klasse_identity.decide_batch(uuid,text[],uuid,uuid)'))
    IS DISTINCT FROM '9938a591c07c737a3ddc8862e7335d17'
 THEN RAISE EXCEPTION 'IDENTITY_POLO_REQUIRES_CANONICAL_FOUNDATION'; END IF;
END $$;

-- Bind scoped assignments to the same institutional membership AND polo school.
-- Existing candidate grants remain unclassified, never promoted to schoolwide.
-- Prefer creating this index CONCURRENTLY via identity_polo_scope_indexes.sql
-- before applying this candidate; IF NOT EXISTS keeps the fallback idempotent.
CREATE UNIQUE INDEX IF NOT EXISTS identity_membership_school_key ON public.escola_users(id,escola_id);
ALTER TABLE klasse_identity.assignments
 ADD COLUMN school_id uuid,
 ADD COLUMN geographic_scope text NOT NULL DEFAULT 'unclassified',
 ADD COLUMN polo_id uuid,
 ADD CONSTRAINT identity_assignment_geography_check CHECK (
   (geographic_scope='unclassified' AND school_id IS NULL AND polo_id IS NULL)
   OR (geographic_scope='organization' AND school_id IS NOT NULL AND polo_id IS NULL
       AND role_code IN ('director_general','director_pedagogical'))
   OR (geographic_scope='polo' AND school_id IS NOT NULL AND polo_id IS NOT NULL
       AND role_code NOT IN ('director_general','director_pedagogical'))),
 ADD CONSTRAINT identity_assignment_membership_school_fk FOREIGN KEY(membership_id,school_id)
   REFERENCES public.escola_users(id,escola_id) ON DELETE RESTRICT,
 ADD CONSTRAINT identity_assignment_polo_fk FOREIGN KEY(school_id,polo_id)
   REFERENCES public.escola_polos(escola_id,id) ON DELETE RESTRICT;
DROP INDEX klasse_identity.identity_assignment_unrevoked;
CREATE UNIQUE INDEX identity_assignment_unrevoked ON klasse_identity.assignments(membership_id,role_code,polo_id)
 NULLS NOT DISTINCT WHERE revoked_at IS NULL AND superseded_at IS NULL;

-- Existing writer and executor remain unclassified-only for grant creation and
-- renewal. No new geographic grants are writable by API principals.
-- Revocation/lifecycle can still revoke any exact grant under the existing
-- SCHOOL-WIDE role delegation; scoped delegation/writers are a later gate.
ALTER POLICY executor_assignments_insert ON klasse_identity.assignments
 WITH CHECK(geographic_scope='unclassified' AND school_id IS NULL AND polo_id IS NULL
 AND created_by=klasse_identity.actor_uid() AND valid_until IS NOT NULL
 AND klasse_identity.can_delegate(membership_id,role_code,valid_until)
 AND EXISTS(SELECT 1 FROM klasse_identity.membership_state st WHERE st.membership_id=assignments.membership_id AND st.state='active')
 AND revoked_at IS NULL AND superseded_at IS NULL);
ALTER POLICY executor_assignments_update ON klasse_identity.assignments
 WITH CHECK(klasse_identity.can_delegate(membership_id,role_code,NULL)
 AND (revoked_at IS NOT NULL OR (geographic_scope='unclassified' AND superseded_at IS NOT NULL)));

-- The old writer is unchanged: an active scoped row blocks its role-level
-- duplicate check; the RLS update fence prevents superseding a scoped row.
-- No scoped grant writer is enabled; only controlled fixture/bootstrap can
-- populate classified rows until delegation and lifecycle are reconciled.
CREATE FUNCTION klasse_identity.assignment_geography_matches(
 p_assignment_school uuid,p_geography text,p_assignment_polo uuid,
 p_school uuid,p_polo uuid,p_turma uuid,p_td uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(
 p_assignment_school=p_school
 AND p_geography IN ('organization','polo')
 AND (p_polo IS NULL OR EXISTS(
   SELECT 1 FROM public.escola_polos po
   WHERE po.escola_id=p_school AND po.id=p_polo AND po.ativo IS TRUE))
 AND (p_geography='organization' OR (
   p_polo IS NOT NULL AND p_assignment_polo=p_polo
   AND EXISTS(SELECT 1 FROM public.escola_user_polos up
     WHERE up.escola_id=p_school AND up.user_id=auth.uid() AND up.polo_id=p_polo)))
 -- A supplied polo cannot be used as a label for an object at a different polo.
 -- For a discipline derive its canonical turma; if both IDs supplied they
 -- must agree. The existing functional scope predicate independently checks
 -- academic ownership/curriculum and tenant.
 AND (p_polo IS NULL OR (p_turma IS NULL AND p_td IS NULL) OR EXISTS(
   SELECT 1 FROM public.turmas t
   JOIN public.escola_turma_polos tp ON tp.escola_id=t.escola_id
     AND tp.turma_id=t.id AND tp.ano_letivo=t.ano_letivo
   WHERE t.escola_id=p_school AND tp.polo_id=p_polo
     AND t.id=coalesce(p_turma,(SELECT td.turma_id FROM public.turma_disciplinas td
       WHERE td.id=p_td AND td.escola_id=p_school))
     AND (p_td IS NULL OR EXISTS(SELECT 1 FROM public.turma_disciplinas td
       WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.id=p_td))))
 ,false)
$$;

CREATE FUNCTION klasse_identity.decide_batch_context(p_school uuid,p_capabilities text[],p_turma uuid,p_td uuid,p_polo uuid,p_explicit boolean)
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
       AND CASE WHEN p_explicit THEN klasse_identity.assignment_geography_matches(a.school_id,a.geographic_scope,a.polo_id,p_school,p_polo,p_turma,p_td)
                ELSE a.geographic_scope='unclassified' END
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
     'authoritative',false) || CASE WHEN p_explicit THEN jsonb_build_object('polo_id',p_polo) ELSE '{}'::jsonb END ORDER BY r.ordinal)
   FROM unnest(p_capabilities) WITH ORDINALITY AS r(capability,ordinal)
   LEFT JOIN klasse_identity.capabilities c ON c.code=r.capability
   LEFT JOIN klasse_identity.domain_transition dt ON member IS NOT NULL AND dt.school_id=p_school AND dt.domain=c.domain AND dt.mode IN ('shadow','legacy')
   LEFT JOIN granted g ON g.capability=r.capability
 );
END $$;
-- The legacy preview stays wire-compatible and never grants from scoped rows.
CREATE OR REPLACE FUNCTION klasse_identity.decide_batch(p_school uuid,p_capabilities text[],p_turma uuid,p_td uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_identity.decide_batch_context(p_school,p_capabilities,p_turma,p_td,NULL,false)
$$;
-- Explicit diagnostic context. Like the existing preview, never authoritative.
CREATE FUNCTION public.klasse_identity_preview_polo_batch(p_school uuid,p_polo uuid,p_capabilities text[],p_turma uuid DEFAULT NULL,p_td uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_identity.decide_batch_context(p_school,p_capabilities,p_turma,p_td,p_polo,true)
$$;
REVOKE ALL ON FUNCTION klasse_identity.assignment_geography_matches(uuid,text,uuid,uuid,uuid,uuid,uuid),
 klasse_identity.decide_batch_context(uuid,text[],uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_identity_preview_polo_batch(uuid,uuid,text[],uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_preview_polo_batch(uuid,uuid,text[],uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
