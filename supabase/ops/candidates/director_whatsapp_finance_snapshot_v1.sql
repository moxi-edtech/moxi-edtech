-- Incremental reader candidate; no schedule, messaging, refresh or Data API table grants.
-- Requires the #942 school-level pilot gate. Future director dispatch must independently
-- verify purpose-specific opt-in and role before reading/reserving/sending.
BEGIN;
CREATE OR REPLACE FUNCTION public.director_finance_whatsapp_snapshot_v1(p_escola_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  yr uuid; school_name text; today date:=(now() AT TIME ZONE 'Africa/Luanda')::date;
  snapshot record; radar_count bigint; radar_amount numeric;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'DIRECTOR_FINANCE_WHATSAPP_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF p_escola_id IS NULL OR to_regclass('public.klasse_academic_whatsapp_gates') IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.klasse_academic_whatsapp_gates g
      WHERE g.escola_id=p_escola_id AND g.enabled AND today BETWEEN g.starts_on AND g.ends_on) THEN RETURN NULL; END IF;
  -- Do not refresh anything; a materialized model that is unavailable is not zero.
  IF (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='internal' AND c.relname IN ('mv_financeiro_dashboard_ano','mv_financeiro_inadimplencia_top_ano')
        AND c.relkind='m' AND c.relispopulated)<>2 THEN RETURN NULL; END IF;
  SELECT e.nome INTO school_name FROM public.escolas e WHERE e.id=p_escola_id AND e.tenant_type='k12' AND e.status='ativa';
  IF school_name IS NULL THEN RETURN NULL; END IF;
  IF (SELECT count(*) FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo AND a.arquivado_em IS NULL)<>1 THEN RETURN NULL; END IF;
  SELECT a.id INTO yr FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo AND a.arquivado_em IS NULL;
  SELECT d.data_referencia,d.sync_status,d.sync_updated_at,d.alunos_inadimplentes,d.total_inadimplente INTO snapshot
    FROM internal.mv_financeiro_dashboard_ano d WHERE d.escola_id=p_escola_id AND d.ano_letivo_id=yr;
  IF NOT FOUND OR snapshot.data_referencia IS DISTINCT FROM today OR snapshot.sync_status IS DISTINCT FROM 'synced'
     OR snapshot.sync_updated_at IS NULL OR snapshot.sync_updated_at < now()-interval '2 hours' OR snapshot.sync_updated_at > now()
     OR snapshot.alunos_inadimplentes IS NULL OR snapshot.total_inadimplente IS NULL
     OR snapshot.alunos_inadimplentes<0 OR snapshot.total_inadimplente<0 THEN RETURN NULL; END IF;
  -- Parity with the indexed one-row-per-student Radar, same school and year.
  -- Do not retrieve identifiers or names, and never scan other schools.
  SELECT count(*), coalesce(sum(r.valor_em_atraso),0) INTO radar_count,radar_amount
    FROM internal.mv_financeiro_inadimplencia_top_ano r WHERE r.escola_id=p_escola_id AND r.ano_letivo_id=yr;
  IF radar_count IS DISTINCT FROM snapshot.alunos_inadimplentes OR radar_amount IS DISTINCT FROM snapshot.total_inadimplente THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('escola_id',p_escola_id,'escola_nome',school_name,'ano_letivo_id',yr,
      'data_referencia',snapshot.data_referencia,'sync_status',snapshot.sync_status,
      'sync_updated_at',to_char(snapshot.sync_updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'alunos_inadimplentes',snapshot.alunos_inadimplentes,'total_inadimplente',snapshot.total_inadimplente);
END $$;
REVOKE ALL ON FUNCTION public.director_finance_whatsapp_snapshot_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.director_finance_whatsapp_snapshot_v1(uuid) TO service_role;
COMMIT;
