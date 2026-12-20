-- One-off reviewed data correction, NOT an automatic migration.
-- Default: dry-run, no deletion. Explicitly approve only after snapshot/maintenance review.
-- SET klasse.approve_zinga_unused_2025 = '1991e4fa-4643-4f1c-a3ff-21851e010b2f';
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
DO $reconcile$
DECLARE
  target_id constant uuid := '1991e4fa-4643-4f1c-a3ff-21851e010b2f';
  school_id constant uuid := '28fd197c-06f7-47a0-a15d-b3a14073697e';
  approved boolean := coalesce(current_setting('klasse.approve_zinga_unused_2025', true) = target_id::text, false);
  y public.anos_letivos%ROWTYPE;
  ref record;
  found_dependency boolean;
  period_ids uuid[];
  deleted_count integer;
BEGIN
  -- A maintenance transaction, never use this from a tenant-facing API.
  -- Block writers only when the reviewed operation is explicitly approved.
  IF approved THEN
    LOCK TABLE public.anos_letivos, public.periodos_letivos IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  END IF;
  SELECT * INTO y FROM public.anos_letivos WHERE id=target_id AND escola_id=school_id;
  IF NOT FOUND THEN
    RAISE NOTICE 'Target already absent; no changes';
    RETURN;
  END IF;
  IF y.ano IS DISTINCT FROM 2025 OR y.ativo IS DISTINCT FROM false
     OR y.arquivado_em IS NOT NULL OR y.data_fim IS NULL OR y.created_at IS NULL
     OR (y.created_at AT TIME ZONE 'Africa/Luanda')::date <= y.data_fim
     OR NOT EXISTS (SELECT 1 FROM public.anos_letivos a WHERE a.escola_id=school_id AND a.ano=2026 AND a.ativo)
  THEN RAISE EXCEPTION 'UNEXPECTED_SESSION_STATE'; END IF;

  SELECT array_agg(id ORDER BY id) INTO period_ids FROM public.periodos_letivos
    WHERE ano_letivo_id=target_id;
  IF cardinality(coalesce(period_ids, ARRAY[]::uuid[])) <> 3
     OR EXISTS (SELECT 1 FROM public.periodos_letivos WHERE ano_letivo_id=target_id
       AND (escola_id IS DISTINCT FROM school_id OR tipo::text <> 'TRIMESTRE'
        OR trava_notas_em IS NOT NULL OR source_template_id IS NOT NULL))
  THEN RAISE EXCEPTION 'UNEXPECTED_PERIOD_STATE'; END IF;

  -- Check every installed FK, including composite keys and CASCADE/SET NULL.
  FOR ref IN
    SELECT c.conrelid::regclass AS child, c.confrelid::regclass AS parent, c.conname,
      string_agg(format('r.%I = p.%I', ca.attname, pa.attname), ' AND ' ORDER BY k.ord) AS predicate
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey,c.confkey) WITH ORDINALITY AS k(ck,pk,ord)
    JOIN pg_attribute ca ON ca.attrelid=c.conrelid AND ca.attnum=k.ck
    JOIN pg_attribute pa ON pa.attrelid=c.confrelid AND pa.attnum=k.pk
    WHERE c.contype='f'
      AND c.confrelid IN ('public.anos_letivos'::regclass,'public.periodos_letivos'::regclass)
      AND NOT (c.confrelid='public.anos_letivos'::regclass AND c.conrelid='public.periodos_letivos'::regclass)
    GROUP BY c.conrelid,c.confrelid,c.conname
    ORDER BY c.conrelid,c.conname
  LOOP
    IF approved THEN EXECUTE format('LOCK TABLE %s IN SHARE ROW EXCLUSIVE MODE NOWAIT',ref.child); END IF;
    IF ref.parent='public.anos_letivos'::regclass THEN
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s r JOIN %s p ON %s WHERE p.id=$1)',ref.child,ref.parent,ref.predicate)
        INTO found_dependency USING target_id;
    ELSE
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s r JOIN %s p ON %s WHERE p.id=ANY($1))',ref.child,ref.parent,ref.predicate)
        INTO found_dependency USING period_ids;
    END IF;
    IF found_dependency THEN RAISE EXCEPTION 'DEPENDENCY: %',ref.conname; END IF;
  END LOOP;

  -- Include legacy reference columns even when no FK was installed.
  FOR ref IN
    SELECT n.nspname, c.relname, a.attname, a.atttypid,
      EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid=c.oid AND x.attname='escola_id' AND NOT x.attisdropped) AS scoped
    FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('public','internal') AND c.relkind IN ('r','p')
      AND NOT c.relispartition AND a.attnum>0 AND NOT a.attisdropped
      AND c.oid <> 'public.periodos_letivos'::regclass
      AND a.attname IN ('ano_letivo_id','session_id','academic_year_id','ano_letivo','periodo_letivo_id','periodo_id',
        'origem_ano_letivo_id','destino_ano_letivo_id','origem_session_id','destino_session_id')
    ORDER BY n.nspname,c.relname,a.attname
  LOOP
    IF ref.atttypid <> 'uuid'::regtype AND NOT ref.scoped THEN CONTINUE; END IF;
    IF approved THEN EXECUTE format('LOCK TABLE %I.%I IN SHARE ROW EXCLUSIVE MODE NOWAIT',ref.nspname,ref.relname); END IF;
    IF ref.atttypid='uuid'::regtype THEN
      IF ref.attname IN ('periodo_letivo_id','periodo_id') THEN
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I WHERE %I=ANY($1))',ref.nspname,ref.relname,ref.attname)
          INTO found_dependency USING period_ids;
      ELSE
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I WHERE %I=$1)',ref.nspname,ref.relname,ref.attname)
          INTO found_dependency USING target_id;
      END IF;
    ELSE
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I WHERE escola_id=$1 AND %I::text IN (''2025'',''2025/2026'',''2025-2026''))',ref.nspname,ref.relname,ref.attname)
        INTO found_dependency USING school_id;
    END IF;
    IF found_dependency THEN RAISE EXCEPTION 'LEGACY_DEPENDENCY: %.%.%',ref.nspname,ref.relname,ref.attname; END IF;
  END LOOP;

  IF NOT approved THEN
    RAISE NOTICE 'Dry-run: exact unused session and three unlinked periods; no data changed';
    RETURN;
  END IF;

  -- Existing DML audit triggers remain enabled. Do not disable safeguards.
  DELETE FROM public.periodos_letivos WHERE ano_letivo_id=target_id AND escola_id=school_id;
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  IF deleted_count <> 3 THEN RAISE EXCEPTION 'PERIOD_DELETE_COUNT_MISMATCH'; END IF;
  DELETE FROM public.anos_letivos WHERE id=target_id AND escola_id=school_id AND ano=2025 AND ativo=false;
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  IF deleted_count <> 1 THEN RAISE EXCEPTION 'SESSION_DELETE_COUNT_MISMATCH'; END IF;
END
$reconcile$;
COMMIT;
