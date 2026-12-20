-- Apply in the same release as professor_attendance_atomic_retry.sql.
-- Both remote environments verified with identical closure body hash.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE definition text;
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.fechar_periodo_academico(uuid,uuid,uuid)')) IS DISTINCT FROM '5bafe88420338b61d5a3423620eef085'
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb)') AND strpos(prosrc,'attendance-period:')>0)
 THEN RAISE EXCEPTION 'ATTENDANCE_CLOSURE_BASELINE_CHANGED'; END IF;
 SELECT pg_get_functiondef(to_regprocedure('public.fechar_periodo_academico(uuid,uuid,uuid)')) INTO definition;
 IF strpos(definition,'  INSERT INTO public.frequencia_status_periodo (')=0 THEN RAISE EXCEPTION 'ATTENDANCE_CLOSURE_FRAGMENT_MISSING'; END IF;
 EXECUTE replace(definition,'  INSERT INTO public.frequencia_status_periodo (',$fragment$
  -- Exclusive period fence, shared by every canonical attendance write.
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance-period:'||v_escola_id::text||':'||p_turma_id::text||':'||p_periodo_letivo_id::text,0));
  INSERT INTO public.frequencia_status_periodo ($fragment$);
END $patch$;
COMMIT;
