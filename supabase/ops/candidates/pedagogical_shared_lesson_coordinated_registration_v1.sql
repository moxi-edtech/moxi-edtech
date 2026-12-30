-- #840 still confirms via the existing coordinated writer. Register the
-- *resulting* exact official group in that same transaction, without a second
-- publication or broader authority. Failure rolls back the original repair.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION internal.register_coordinated_shared_lesson_v1(
 p_school uuid,p_year uuid,p_turma uuid,p_peer uuid,p_subject uuid
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $register$
DECLARE plan jsonb; receipt jsonb;
BEGIN
 plan:=public.pedagogical_shared_lesson_adopt_v1(p_school,p_year,p_turma,p_peer,p_subject);
 IF plan->>'status' IS DISTINCT FROM 'ready'
 THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_REVIEW_REQUIRED' USING ERRCODE='PT409'; END IF;
 receipt:=public.pedagogical_shared_lesson_adopt_v1(p_school,p_year,p_turma,p_peer,p_subject,plan->>'confirmation');
 IF receipt->>'status' IS DISTINCT FROM 'adopted'
 THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_REVIEW_REQUIRED' USING ERRCODE='PT409'; END IF;
END
$register$;
REVOKE ALL ON FUNCTION internal.register_coordinated_shared_lesson_v1(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Older first-assignment confirmations can contain different anchor links on
-- different weekly times. Keep such exact legacy schedules usable, but do not
-- manufacture a single group. New unambiguous official links are registered.
CREATE FUNCTION internal.register_confirmed_first_joint_v1(
 p_school uuid,p_year uuid,p_turma uuid,p_subject uuid,p_plan jsonb
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $first$
DECLARE peer uuid; plan jsonb; receipt jsonb;
BEGIN
 FOR peer IN SELECT DISTINCT (i->>'peer_turma_id')::uuid FROM jsonb_array_elements(p_plan) i LOOP
   plan:=public.pedagogical_shared_lesson_adopt_v1(p_school,p_year,p_turma,peer,p_subject);
   IF plan->>'status'='ready' THEN
     receipt:=public.pedagogical_shared_lesson_adopt_v1(p_school,p_year,p_turma,peer,p_subject,plan->>'confirmation');
     IF receipt->>'status' IS DISTINCT FROM 'adopted'
     THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_REVIEW_REQUIRED' USING ERRCODE='PT409'; END IF;
   ELSIF plan->>'status'='blocked' AND EXISTS(
     SELECT 1 FROM internal.shared_lesson_members m WHERE m.school_id=p_school AND m.year_id=p_year
       AND m.subject_id=p_subject AND m.turma_id IN(p_turma,peer) AND m.left_applied_at IS NULL)
   THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_REVIEW_REQUIRED' USING ERRCODE='PT409';
   END IF;
 END LOOP;
END
$first$;
REVOKE ALL ON FUNCTION internal.register_confirmed_first_joint_v1(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
DO $patch$
DECLARE target regprocedure:='internal.pedagogical_joint_coordinated_apply_v1(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb)'::regprocedure;
 def text; previous_acl aclitem[];
 old constant text:=' RETURN jsonb_build_object(''assignment'',v_assignment,''published'',v_published,''joint_slots'',v_expected_count);';
 replacement constant text:=' PERFORM internal.register_coordinated_shared_lesson_v1(p_school,p_year,p_turma,p_peer,v_subject);'||chr(10)||old;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=target AND md5(p.prosrc)='fd619e29d0914c06ccf59215bdb9603d'
    AND p.prosecdef=false AND pg_get_userbyid(p.proowner)=current_user)
 THEN RAISE EXCEPTION 'SHARED_LESSON_COORDINATED_PREDECESSOR_DRIFT'; END IF;
 SELECT pg_get_functiondef(oid),proacl INTO def,previous_acl FROM pg_proc WHERE oid=target;
 IF length(def)-length(replace(def,old,''))<>length(old)
 THEN RAISE EXCEPTION 'SHARED_LESSON_COORDINATED_ANCHOR_DRIFT'; END IF;
 EXECUTE replace(def,old,replacement);
 IF (SELECT proacl FROM pg_proc WHERE oid=target) IS DISTINCT FROM previous_acl THEN
 RAISE EXCEPTION 'SHARED_LESSON_COORDINATED_ACL_DRIFT'; END IF;
 -- The exact working-version first-assignment contract, including #831,
 -- is the other sanctioned path that publishes an explicitly linked lesson.
 target:='public.pedagogical_joint_first_assignment_v1(uuid,uuid,uuid,uuid,jsonb)'::regprocedure;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=target AND md5(p.prosrc) IN ('b3d862cba3574386d8227c7560714fbd','3dee57290d6c1bbed29d035914b2bf0d')
    AND p.prosecdef=true AND pg_get_userbyid(p.proowner)=current_user)
 THEN RAISE EXCEPTION 'SHARED_LESSON_FIRST_ASSIGNMENT_PREDECESSOR_DRIFT'; END IF;
 SELECT pg_get_functiondef(oid),proacl INTO def,previous_acl FROM pg_proc WHERE oid=target;
 IF length(def)-length(replace(def,' RETURN v_result;',''))<>length(' RETURN v_result;')
 THEN RAISE EXCEPTION 'SHARED_LESSON_FIRST_ASSIGNMENT_ANCHOR_DRIFT'; END IF;
 EXECUTE replace(def,' RETURN v_result;',' PERFORM internal.register_confirmed_first_joint_v1(p_escola_id,v_year,p_turma_id,v_subject,v_plan);'||chr(10)||' RETURN v_result;');
 IF (SELECT proacl FROM pg_proc WHERE oid=target) IS DISTINCT FROM previous_acl THEN
 RAISE EXCEPTION 'SHARED_LESSON_FIRST_ASSIGNMENT_ACL_DRIFT'; END IF;
END
$patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
