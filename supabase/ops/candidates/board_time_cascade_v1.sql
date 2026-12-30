-- Allow time-only changes through the existing reordering transaction.
-- The slot protection trigger, authorisation, exclusion constraint and locks remain unchanged.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
  f regprocedure:='public.horario_slots_save_reorder_v1(uuid,jsonb,jsonb)'::regprocedure;
  src text:=pg_get_functiondef(f);
  old_check constant text:=$old$ IF v_staged=0 THEN RAISE EXCEPTION 'SLOT_REORDER_STALE' USING ERRCODE='40001'; END IF;$old$;
  new_check constant text:=$new$ IF v_staged=0 AND (
    jsonb_array_length(v_payload)<>jsonb_array_length(p_previous)
    OR NOT EXISTS (
      SELECT 1 FROM jsonb_to_recordset(v_payload) AS t(id uuid,inicio time,fim time)
      JOIN jsonb_to_recordset(p_previous) AS p(id uuid,inicio time,fim time) USING(id)
      WHERE (t.inicio,t.fim) IS DISTINCT FROM (p.inicio,p.fim)
    )
    OR EXISTS (
      SELECT 1 FROM jsonb_to_recordset(v_payload) AS t(id uuid,is_intervalo bool)
      JOIN jsonb_to_recordset(p_previous) AS p(id uuid,is_intervalo bool) USING(id)
      WHERE coalesce(t.is_intervalo,false) IS DISTINCT FROM coalesce(p.is_intervalo,false)
    )
 ) THEN RAISE EXCEPTION 'SLOT_REORDER_STALE' USING ERRCODE='40001'; END IF;$new$;
BEGIN
 IF length(src)-length(replace(src,old_check,''))<>length(old_check)
 OR length(src)-length(replace(src,'NOT BETWEEN 2 AND 224',''))<>2*length('NOT BETWEEN 2 AND 224')
 THEN RAISE EXCEPTION 'BOARD_TIME_REORDER_BASELINE_CHANGED'; END IF;
 EXECUTE replace(replace(src,old_check,new_check),'NOT BETWEEN 2 AND 224','NOT BETWEEN 1 AND 224');
END $patch$;
COMMIT;
