-- Warp stage 1. Optimise only the read-only move planner after #794.
-- Keeps editor integrity checks, school/role authority, revision tokens, and
-- all write-path locks untouched. Do not use with the legacy Warp candidate.
BEGIN;
SET LOCAL lock_timeout='4s';
DO $patch$
DECLARE fn regprocedure:=to_regprocedure('internal.pedagogical_joint_coordinated_moves_v1(uuid,uuid,uuid,uuid,uuid,uuid)');
 definition text; before_body text; after_body text;
 permissions_before record; permissions_after record;
 old_live constant text:=$find$ WITH RECURSIVE live AS MATERIALIZED ($find$;
 new_live constant text:=$new$ WITH RECURSIVE live AS NOT MATERIALIZED ($new$;
 old_peer constant text:=$find$ ), joint AS MATERIALIZED (
  SELECT l.* FROM live l JOIN public.horario_slots s ON s.id=internal.joint_same_clock_active_slot_v1(p_school,l.slot_id) AND s.escola_id=p_school
  WHERE l.turma_id=p_peer AND l.disciplina_id=p_subject AND l.professor_id=p_professor
   AND l.aula_conjunta_turma_id IS NULL AND s.retired_at IS NULL AND NOT coalesce(s.is_intervalo,false)
$find$;
 new_peer constant text:=$new$ ), peer_joint AS MATERIALIZED (
  SELECT l.* FROM live l
  WHERE l.turma_id=p_peer AND l.disciplina_id=p_subject AND l.professor_id=p_professor
   AND l.aula_conjunta_turma_id IS NULL
 ), joint AS MATERIALIZED (
  SELECT pj.* FROM peer_joint pj
  JOIN public.horario_slots s ON s.id=internal.joint_same_clock_active_slot_v1(p_school,pj.slot_id) AND s.escola_id=p_school
  WHERE s.retired_at IS NULL AND NOT coalesce(s.is_intervalo,false)
$new$;
BEGIN
 SELECT prosrc INTO before_body FROM pg_proc WHERE oid=fn;
 IF md5(before_body) IS DISTINCT FROM 'd7774857268e415136e0b2df1c85f79c'
 THEN RAISE EXCEPTION 'Joint moves authority predecessor changed; do not install.'; END IF;
 IF length(before_body)-length(replace(before_body,old_live,''))<>length(old_live)
  OR length(before_body)-length(replace(before_body,old_peer,''))<>length(old_peer)
 THEN RAISE EXCEPTION 'Joint moves patch does not match each fragment exactly once.'; END IF;
 SELECT proowner,proacl,prosecdef,proconfig,provolatile INTO permissions_before FROM pg_proc WHERE oid=fn;
 definition:=pg_get_functiondef(fn);
 definition:=replace(replace(definition,old_live,new_live),old_peer,new_peer);
 EXECUTE definition;
 SELECT prosrc INTO after_body FROM pg_proc WHERE oid=fn;
 SELECT proowner,proacl,prosecdef,proconfig,provolatile INTO permissions_after FROM pg_proc WHERE oid=fn;
 IF md5(after_body) IS DISTINCT FROM 'f244ef857d3e84dfff318d9f0f2ccc87' OR permissions_before IS DISTINCT FROM permissions_after
 THEN RAISE EXCEPTION 'Joint moves definition or authority metadata diverged.'; END IF;
END $patch$;
COMMIT;
