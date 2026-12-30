-- Incremental: keep a teacher assignment scoped when versioning a published timetable.
-- The sync queue already supplies the canonical teacher for the selected discipline.
-- Do not backfill other subjects while the strict transaction payload is being checked.
BEGIN;
DO $patch$
DECLARE
  fn regprocedure := 'internal.guard_teacher_timetable_publication()'::regprocedure;
  src text;
  ddl text;
  old_scope text := $scope$  v_periods integer; v_minutes bigint; v_invalid integer; v_subject uuid;$scope$;
  old_authority text := $auth$    IF NOT klasse_private.pedagogical_manual_timetable_context(NEW.escola_id,NEW.turma_id,NEW.id,'write') AND NOT klasse_private.pedagogical_sync_context($auth$;
  authority_end text := $stop$    THEN PERFORM klasse_private.assert_pedagogical_timetable(NEW.escola_id,NEW.turma_id); END IF;$stop$;
  owner_fill text := $fill$    UPDATE public.quadro_horarios q SET professor_id=v_owner.canonical_owner
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id AND q.disciplina_id=v_subject AND q.professor_id IS NULL;$fill$;
BEGIN
  SELECT prosrc, pg_get_functiondef(oid) INTO STRICT src, ddl FROM pg_proc WHERE oid=fn;
  IF md5(src) <> 'ae3f69e28000cc59a45764adb7304e98' THEN
    RAISE EXCEPTION 'Scoped timetable teacher sync: publication guard changed; reconcile the installed contract.';
  END IF;
  ddl:=replace(ddl,old_scope,old_scope||E'\n  v_assignment_sync boolean := false;');
  ddl:=replace(ddl,old_authority,$new$    IF NOT klasse_private.pedagogical_manual_timetable_context(NEW.escola_id,NEW.turma_id,NEW.id,'write') THEN
      v_assignment_sync:=klasse_private.pedagogical_sync_context($new$);
  ddl:=replace(ddl,authority_end,$new$      ;
      IF NOT v_assignment_sync THEN PERFORM klasse_private.assert_pedagogical_timetable(NEW.escola_id,NEW.turma_id); END IF;
    END IF;$new$);
  ddl:=replace(ddl,owner_fill,'    IF NOT v_assignment_sync THEN'||E'\n'||owner_fill||E'\n    END IF;');
  IF position('IF NOT v_assignment_sync THEN' IN ddl)=0 OR position('v_assignment_sync:=klasse_private.pedagogical_sync_context(' IN ddl)=0 THEN
    RAISE EXCEPTION 'Scoped timetable teacher sync: guard patch did not match.';
  END IF;
  EXECUTE ddl;
END
$patch$;
COMMIT;
