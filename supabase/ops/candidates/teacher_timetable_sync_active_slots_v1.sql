-- Incremental fix for the installed post-director-authority sync.
-- No data repair/replay. Keep the canonical writer, locks and authorization intact.
BEGIN;
SET LOCAL lock_timeout = '4s';
DO $patch$
DECLARE
 fn constant regprocedure := 'internal.flush_teacher_timetable_sync()'::regprocedure;
 src text; ddl text; acl aclitem[]; owner_oid oid;
 anchor constant text := E'      IF v_changed>0 THEN\n        BEGIN\n          IF v_dp THEN';
 replacement constant text := $body$      IF v_changed>0 THEN
        -- A teacher assignment is not an authorization to change lesson times.
        -- Resolve the entire outgoing board only when it is about to be written.
        BEGIN
          WITH resolved AS MATERIALIZED (
            SELECT x.item, CASE WHEN s.id IS NULL THEN NULL
              WHEN s.retired_at IS NULL THEN s.id
              ELSE internal.joint_same_clock_active_slot_v1(NEW.escola_id,s.id)
            END AS active_id
            FROM jsonb_array_elements(v_items) x(item)
            LEFT JOIN public.horario_slots s
              ON s.id=(x.item->>'slot_id')::uuid AND s.escola_id=NEW.escola_id
          )
          SELECT jsonb_agg(r.item || jsonb_build_object('slot_id',r.active_id) ORDER BY r.active_id),
                 count(DISTINCT r.active_id)
          INTO v_items,v_resolved_slots
          FROM resolved r;
        EXCEPTION WHEN SQLSTATE 'PT409' THEN
          IF SQLERRM <> 'JOINT_REPAIR_TIME_CHANGED' THEN RAISE; END IF;
          RAISE EXCEPTION 'HORARIO_SYNC_SLOT_UNRESOLVED' USING ERRCODE='PT409';
        END;
        IF v_resolved_slots <> v_rows THEN
          RAISE EXCEPTION 'HORARIO_SYNC_SLOT_UNRESOLVED' USING ERRCODE='PT409';
        END IF;

        BEGIN
          IF v_dp THEN$body$;
BEGIN
 SELECT prosrc,pg_get_functiondef(oid),proacl,proowner
 INTO STRICT src,ddl,acl,owner_oid FROM pg_proc WHERE oid=fn;
 -- Production also has the independent multi-turma joint-anchor change.
 IF md5(src) NOT IN ('14697d34a877025853e880981da24b57','af099f35044f548bcf50fd420e33aea4')
    OR length(ddl)-length(replace(ddl,anchor,'')) <> length(anchor)
 THEN RAISE EXCEPTION 'Teacher timetable sync predecessor changed; reconcile before installing.'; END IF;
 IF to_regprocedure('internal.joint_same_clock_active_slot_v1(uuid,uuid)') IS NULL
 THEN RAISE EXCEPTION 'Teacher timetable sync requires the installed active-slot resolver.'; END IF;
 ddl:=replace(ddl,anchor,replacement);
 ddl:=replace(ddl,'v_changed integer;','v_changed integer; v_resolved_slots integer;');
 IF position('v_resolved_slots integer;' IN ddl)=0
 THEN RAISE EXCEPTION 'Teacher timetable sync declaration patch did not match.'; END IF;
 EXECUTE ddl;
 IF EXISTS (SELECT 1 FROM pg_proc WHERE oid=fn AND
   (proowner<>owner_oid OR proacl IS DISTINCT FROM acl))
 THEN RAISE EXCEPTION 'Teacher timetable sync privileges changed.'; END IF;
END
$patch$;
COMMIT;
