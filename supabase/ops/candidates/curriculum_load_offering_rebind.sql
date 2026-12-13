-- Incremental reconciliation of the installed canonical publisher.
-- No historical replay, no client grants, no changes to historical academic rows.
BEGIN;

-- Structural proof: one and only one load delta in an otherwise equivalent
-- class curriculum. Existing group, assessment, catalogue and period semantics
-- are compared, not inferred from a caller-supplied flag.
CREATE FUNCTION internal.curriculum_load_rebind_allowed_v1(p_school uuid,p_offer uuid,p_target uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $proof$
DECLARE o public.turma_disciplinas%ROWTYPE; om public.curso_matriz%ROWTYPE; nm public.curso_matriz%ROWTYPE;
 oc public.curso_curriculos%ROWTYPE; nc public.curso_curriculos%ROWTYPE; t public.turmas%ROWTYPE;
 v_delta integer; v_old_rows integer; v_new_rows integer;
BEGIN
 IF public.safe_auth_uid() IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
 OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR public.curriculo_self_service_allowed_v1(p_school) IS DISTINCT FROM true THEN RETURN false; END IF;
 SELECT * INTO o FROM public.turma_disciplinas WHERE id=p_offer AND escola_id=p_school;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO om FROM public.curso_matriz WHERE id=o.curso_matriz_id AND escola_id=p_school;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO nm FROM public.curso_matriz WHERE id=p_target AND escola_id=p_school;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO oc FROM public.curso_curriculos WHERE id=om.curso_curriculo_id AND escola_id=p_school;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO nc FROM public.curso_curriculos WHERE id=nm.curso_curriculo_id AND escola_id=p_school;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO t FROM public.turmas WHERE id=o.turma_id AND escola_id=p_school;
 IF NOT FOUND THEN RETURN false; END IF;
 IF oc.status<>'archived' OR nc.status<>'published' OR nc.version<=oc.version
 OR oc.classe_id IS NULL OR (oc.curso_id,oc.classe_id,oc.ano_letivo_id) IS DISTINCT FROM (nc.curso_id,nc.classe_id,nc.ano_letivo_id)
 OR (t.curso_id,t.classe_id,t.ano_letivo_id,t.session_id) IS DISTINCT FROM (nc.curso_id,nc.classe_id,nc.ano_letivo_id,nc.ano_letivo_id)
 OR t.status_validacao IS DISTINCT FROM 'ativo' OR t.status_fecho IS DISTINCT FROM 'ABERTO'
 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=t.ano_letivo_id AND y.escola_id=p_school AND y.ativo)
 OR NOT coalesce(om.ativo,false) OR NOT coalesce(nm.ativo,false)
 OR (om.curso_id,om.classe_id,om.disciplina_id) IS DISTINCT FROM (nm.curso_id,nm.classe_id,nm.disciplina_id)
 OR o.avaliacao_disciplina_id IS DISTINCT FROM coalesce(om.avaliacao_disciplina_id,om.disciplina_id)
 OR EXISTS(SELECT 1 FROM public.turma_disciplinas x JOIN public.curso_matriz m ON m.id=x.curso_matriz_id AND m.escola_id=x.escola_id
  WHERE x.escola_id=p_school AND x.turma_id=t.id AND x.id<>o.id AND m.disciplina_id=om.disciplina_id)
 THEN RETURN false; END IF;
 -- Both sides must contain exactly the same unique catalogue identities.
 SELECT count(*) INTO v_old_rows FROM public.curso_matriz WHERE escola_id=p_school AND curso_curriculo_id=oc.id;
 SELECT count(*) INTO v_new_rows FROM public.curso_matriz WHERE escola_id=p_school AND curso_curriculo_id=nc.id;
 IF v_old_rows<>v_new_rows OR EXISTS(
  SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_school AND m.curso_curriculo_id IN (oc.id,nc.id)
  GROUP BY m.curso_curriculo_id,m.disciplina_id HAVING count(*)<>1
 ) THEN RETURN false; END IF;
 IF EXISTS(
  SELECT 1 FROM public.curso_matriz a LEFT JOIN public.curso_matriz b ON b.escola_id=a.escola_id
   AND b.curso_curriculo_id=nc.id AND b.disciplina_id=a.disciplina_id
  WHERE a.escola_id=p_school AND a.curso_curriculo_id=oc.id
   AND (b.id IS NULL OR
   (to_jsonb(a)-ARRAY['id','curso_curriculo_id','created_at','ordem','carga_horaria','carga_horaria_semanal'])
   IS DISTINCT FROM (to_jsonb(b)-ARRAY['id','curso_curriculo_id','created_at','ordem','carga_horaria','carga_horaria_semanal']))
 ) THEN RETURN false; END IF;
 SELECT count(*) INTO v_delta FROM public.curso_matriz a JOIN public.curso_matriz b
  ON b.escola_id=a.escola_id AND b.curso_curriculo_id=nc.id AND b.disciplina_id=a.disciplina_id
 WHERE a.escola_id=p_school AND a.curso_curriculo_id=oc.id
  AND (a.carga_horaria,a.carga_horaria_semanal) IS DISTINCT FROM (b.carga_horaria,b.carga_horaria_semanal);
 IF v_delta<>1 OR EXISTS(
  SELECT 1 FROM public.curso_matriz a JOIN public.curso_matriz b ON b.escola_id=a.escola_id
    AND b.curso_curriculo_id=nc.id AND b.disciplina_id=a.disciplina_id
  WHERE a.escola_id=p_school AND a.curso_curriculo_id=oc.id
   AND (a.carga_horaria,a.carga_horaria_semanal) IS DISTINCT FROM (b.carga_horaria,b.carga_horaria_semanal)
   AND (NOT coalesce(b.ativo,false) OR b.entra_no_horario IS DISTINCT FROM true
    OR b.carga_horaria_semanal IS NULL OR b.carga_horaria_semanal NOT BETWEEN 1 AND 40
    OR b.carga_horaria IS DISTINCT FROM b.carga_horaria_semanal)
 ) THEN RETURN false; END IF;
 -- The newly confirmed load is authoritative for the open offering.
 -- A historical or independently overridden explicit load is not silently
 -- replaced; closed turmas remain outside the synchronizer's scope.
 IF (om.carga_horaria,om.carga_horaria_semanal) IS DISTINCT FROM (nm.carga_horaria,nm.carga_horaria_semanal)
  AND o.carga_horaria_semanal IS NOT NULL
  AND o.carga_horaria_semanal IS DISTINCT FROM om.carga_horaria_semanal
 THEN RETURN false; END IF;
 RETURN true;
END $proof$;
REVOKE ALL ON FUNCTION internal.curriculum_load_rebind_allowed_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.curriculum_load_rebind_allowed_v1(uuid,uuid,uuid) TO klasse_curriculum_writer;

-- Allow the existing executor one additional column; the invoker trigger
-- verifies the full row and the exact published pair before any load update.
GRANT UPDATE(carga_horaria_semanal) ON public.turma_disciplinas TO klasse_curriculum_writer;
CREATE FUNCTION internal.guard_curriculum_offering_load_rebind_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
DECLARE v_target integer; v_old_load integer; v_new_load integer;
BEGIN
 IF NEW.curso_matriz_id IS DISTINCT FROM OLD.curso_matriz_id THEN
  SELECT carga_horaria_semanal INTO v_old_load FROM public.curso_matriz WHERE id=OLD.curso_matriz_id AND escola_id=OLD.escola_id;
  SELECT carga_horaria_semanal INTO v_new_load FROM public.curso_matriz WHERE id=NEW.curso_matriz_id AND escola_id=NEW.escola_id;
  IF v_old_load IS DISTINCT FROM v_new_load AND current_user<>'klasse_curriculum_writer'
    AND public.safe_auth_uid() IS NOT NULL THEN
   RAISE EXCEPTION 'CURRICULUM_LOAD_REBIND_FORBIDDEN' USING ERRCODE='42501';
  END IF;
 END IF;
 IF current_user='klasse_curriculum_writer' AND NEW.carga_horaria_semanal IS DISTINCT FROM OLD.carga_horaria_semanal THEN
  IF NEW.curso_matriz_id IS NOT DISTINCT FROM OLD.curso_matriz_id
   OR (to_jsonb(NEW)-ARRAY['curso_matriz_id','carga_horaria_semanal']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['curso_matriz_id','carga_horaria_semanal'])
   OR internal.curriculum_load_rebind_allowed_v1(OLD.escola_id,OLD.id,NEW.curso_matriz_id) IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'CURRICULUM_LOAD_REBIND_FORBIDDEN' USING ERRCODE='42501'; END IF;
  SELECT carga_horaria_semanal INTO STRICT v_target FROM public.curso_matriz WHERE id=NEW.curso_matriz_id AND escola_id=OLD.escola_id;
  IF NEW.carga_horaria_semanal IS DISTINCT FROM v_target
  THEN RAISE EXCEPTION 'CURRICULUM_LOAD_REBIND_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION internal.guard_curriculum_offering_load_rebind_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_00_load_rebind BEFORE UPDATE OF curso_matriz_id,carga_horaria_semanal ON public.turma_disciplinas
 FOR EACH ROW EXECUTE FUNCTION internal.guard_curriculum_offering_load_rebind_v1();

-- Existing authorized migration principal may SET ROLE; never change ownership.
DO $owner_preflight$
BEGIN
 IF (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='public.curriculo_sync_published_offerings(uuid,uuid,uuid,uuid)'::regprocedure) IS DISTINCT FROM 'klasse_curriculum_writer'
 OR NOT pg_has_role(current_user,'klasse_curriculum_writer','SET')
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname='klasse_curriculum_writer' AND (rolcanlogin OR rolbypassrls OR rolsuper))
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 THEN RAISE EXCEPTION 'CURRICULUM_WRITER_INSTALL_AUTHORITY_MISMATCH'; END IF;
END $owner_preflight$;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
DO $patch$
DECLARE d text; a text; b text;
BEGIN
 SELECT pg_get_functiondef('public.curriculo_sync_published_offerings(uuid,uuid,uuid,uuid)'::regprocedure) INTO d;
 IF md5(d)<>'e08bd1248affae52d8fe76c4f4bd005a' THEN RAISE EXCEPTION 'LOAD_SYNC_BASELINE_MISMATCH'; END IF;
 a:=$a$HAVING count(*)<>1 OR bool_or((to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
      IS DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))$a$;
 b:=$b$HAVING count(*)<>1 OR bool_or(
     (to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
      IS DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
     AND NOT internal.curriculum_load_rebind_allowed_v1(v_school,td.id,newm.id))$b$;
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'LOAD_SYNC_VALIDATION_ANCHOR'; END IF; d:=replace(d,a,b);
 a:=$a$SELECT td.id,d.matriz_id FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id$a$;
 b:=$b$SELECT td.id,d.matriz_id,
      CASE WHEN internal.curriculum_load_rebind_allowed_v1(v_school,td.id,d.matriz_id)
       AND (om.carga_horaria,om.carga_horaria_semanal) IS DISTINCT FROM (nm.carga_horaria,nm.carga_horaria_semanal)
       THEN nm.carga_horaria_semanal ELSE td.carga_horaria_semanal END AS carga
    FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
    JOIN public.curso_matriz nm ON nm.id=d.matriz_id AND nm.escola_id=v_school$b$;
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'LOAD_SYNC_CANDIDATE_ANCHOR'; END IF; d:=replace(d,a,b);
 a:='UPDATE public.turma_disciplinas td SET curso_matriz_id=c.matriz_id FROM candidates c';
 b:='UPDATE public.turma_disciplinas td SET curso_matriz_id=c.matriz_id,carga_horaria_semanal=c.carga FROM candidates c';
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'LOAD_SYNC_UPDATE_ANCHOR'; END IF; d:=replace(d,a,b);
 EXECUTE d;
END $patch$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;

DO $patch_triggers$
DECLARE d text; a text; b text;
BEGIN
 SELECT pg_get_functiondef('internal.raa_offering_snapshot_guard_v1()'::regprocedure) INTO d;
 IF md5(d)<>'2a470f5e3d29dbdee1e7d09dbea12fd4' THEN RAISE EXCEPTION 'LOAD_RAA_BASELINE_MISMATCH'; END IF;
 a:=$a$IF internal.language_transition_assert_pair_v1(OLD.escola_id,OLD.id,NEW.curso_matriz_id) IS DISTINCT FROM true$a$;
 -- Preserve the original language transition branch verbatim. Allow only
 -- the exact load rebind before entering its identity-changing guard.
 b:=$b$IF internal.language_transition_assert_pair_v1(OLD.escola_id,OLD.id,NEW.curso_matriz_id) IS DISTINCT FROM true$b$;
 a:=$a$IF current_user<>'klasse_curriculum_writer'
   OR (to_jsonb(NEW)-'curso_matriz_id') IS DISTINCT FROM (to_jsonb(OLD)-'curso_matriz_id')$a$;
 b:=$b$IF current_user='klasse_curriculum_writer'
   AND (to_jsonb(NEW)-ARRAY['curso_matriz_id','carga_horaria_semanal']) IS NOT DISTINCT FROM (to_jsonb(OLD)-ARRAY['curso_matriz_id','carga_horaria_semanal'])
   AND internal.curriculum_load_rebind_allowed_v1(OLD.escola_id,OLD.id,NEW.curso_matriz_id)
   AND NEW.carga_horaria_semanal IS NOT DISTINCT FROM
    (SELECT CASE WHEN (o.carga_horaria,o.carga_horaria_semanal) IS DISTINCT FROM (m.carga_horaria,m.carga_horaria_semanal) THEN m.carga_horaria_semanal ELSE OLD.carga_horaria_semanal END FROM public.curso_matriz m JOIN public.curso_matriz o ON o.id=OLD.curso_matriz_id AND o.escola_id=m.escola_id WHERE m.escola_id=OLD.escola_id AND m.id=NEW.curso_matriz_id)
  THEN
   -- Evaluation identity and frozen snapshot are unchanged. Continue to
   -- the original snapshot/model immutability checks below.
   NULL;
  ELSE
  IF current_user<>'klasse_curriculum_writer'
   OR (to_jsonb(NEW)-'curso_matriz_id') IS DISTINCT FROM (to_jsonb(OLD)-'curso_matriz_id')$b$;
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'LOAD_RAA_GUARD_ANCHOR'; END IF; d:=replace(d,a,b);
 a:=$a$  THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
 END IF;
 IF NEW.avaliacao_modelo_snapshot$a$;
 b:=$b$  THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
  END IF;
 END IF;
 IF NEW.avaliacao_modelo_snapshot$b$;
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'LOAD_RAA_END_ANCHOR'; END IF; d:=replace(d,a,b);
 EXECUTE d;

 SELECT pg_get_functiondef('internal.capture_teacher_timetable_sync()'::regprocedure) INTO d;
 IF md5(d)<>'125c092af77957c5c53557685a919a02' THEN RAISE EXCEPTION 'LOAD_TEACHER_BASELINE_MISMATCH'; END IF;
 a:=$a$  v_old uuid; v_new uuid; v_year uuid; v_initial record;$a$;
 b:=a||' v_load_rebind boolean;';
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'LOAD_TEACHER_DECL_ANCHOR'; END IF; d:=replace(d,a,b);
 a:=$a$          PERFORM public.horario_assert_writer(NEW.escola_id);$a$;
 b:=$b$          v_load_rebind:=internal.curriculum_load_rebind_allowed_v1(OLD.escola_id,OLD.id,NEW.curso_matriz_id)
            AND (to_jsonb(NEW)-ARRAY['curso_matriz_id','carga_horaria_semanal']) IS NOT DISTINCT FROM (to_jsonb(OLD)-ARRAY['curso_matriz_id','carga_horaria_semanal'])
            AND NEW.carga_horaria_semanal IS NOT DISTINCT FROM
             (SELECT CASE WHEN (o.carga_horaria,o.carga_horaria_semanal) IS DISTINCT FROM (m.carga_horaria,m.carga_horaria_semanal) THEN m.carga_horaria_semanal ELSE OLD.carga_horaria_semanal END FROM public.curso_matriz m JOIN public.curso_matriz o ON o.id=OLD.curso_matriz_id AND o.escola_id=m.escola_id WHERE m.escola_id=OLD.escola_id AND m.id=NEW.curso_matriz_id);
          IF NOT coalesce(v_load_rebind,false) THEN PERFORM public.horario_assert_writer(NEW.escola_id); END IF;$b$;
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'LOAD_TEACHER_AUTH_ANCHOR'; END IF; d:=replace(d,a,b);
 a:=$a$          IF (to_jsonb(NEW)-'curso_matriz_id') IS DISTINCT FROM (to_jsonb(OLD)-'curso_matriz_id')$a$;
 b:=$b$          IF NOT coalesce(v_load_rebind,false) AND ((to_jsonb(NEW)-'curso_matriz_id') IS DISTINCT FROM (to_jsonb(OLD)-'curso_matriz_id')$b$;
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'LOAD_TEACHER_GUARD_ANCHOR'; END IF; d:=replace(d,a,b);
 a:=$a$               FOR SHARE OF om,oc,nm,nc,t,y
             )
          THEN RAISE EXCEPTION 'HORARIO_DOCENTE_IDENTIDADE'$a$;
 b:=$b$               FOR SHARE OF om,oc,nm,nc,t,y
             ))
          THEN RAISE EXCEPTION 'HORARIO_DOCENTE_IDENTIDADE'$b$;
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'LOAD_TEACHER_END_ANCHOR'; END IF; d:=replace(d,a,b);
 EXECUTE d;
END $patch_triggers$;
COMMIT;
