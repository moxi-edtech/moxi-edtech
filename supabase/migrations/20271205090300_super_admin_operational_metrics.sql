BEGIN;

-- Existing rows retain unknown origin. An authenticated SQL writer can still
-- append legacy events but cannot set the marker used by global analytics.
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS command_center_source text
  CHECK (command_center_source IN ('portal_report', 'server_operation'));
CREATE OR REPLACE FUNCTION public.guard_command_center_audit_source()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.command_center_source IS NOT NULL AND current_user <> 'service_role' THEN
    RAISE EXCEPTION 'AUDIT_SOURCE_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_command_center_audit_source ON public.audit_logs;
CREATE TRIGGER guard_command_center_audit_source BEFORE INSERT OR UPDATE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.guard_command_center_audit_source();
REVOKE UPDATE, DELETE, TRUNCATE, TRIGGER ON public.audit_logs FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS audit_logs_cc_source_time ON public.audit_logs(command_center_source,created_at DESC)
  WHERE command_center_source IS NOT NULL;
CREATE INDEX IF NOT EXISTS servico_pedidos_cc_reconciliation ON public.servico_pedidos(escola_id,reason_code,created_at)
  WHERE servico_codigo='SERV_REMATRICULA' AND status='pending_payment'
  AND reason_code IN ('REMATRICULA_RECONCILIATION_REQUIRED','REMATRICULA_LEGACY_REVIEW_REQUIRED');
CREATE INDEX IF NOT EXISTS atendimento_cc_inicio ON public.atendimentos_balcao(iniciado_em);
CREATE INDEX IF NOT EXISTS pagamentos_saas_cc_confirmado ON public.pagamentos_saas(confirmado_em) WHERE status='confirmado';

CREATE OR REPLACE FUNCTION public.klasse_command_center_report(p_section text, p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
SET statement_timeout='5s' AS $$
DECLARE
  result jsonb;
  since_date timestamptz := now() - interval '30 days';
BEGIN
  IF NOT EXISTS (SELECT FROM public.profiles WHERE user_id=(SELECT auth.uid()) AND deleted_at IS NULL
    AND lower(trim(role::text)) IN ('super_admin','global_admin','superadmin')) THEN
    RAISE EXCEPTION 'GLOBAL_PROFILE_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR p_offset % 25 <> 0 THEN
    RAISE EXCEPTION 'INVALID_OFFSET' USING ERRCODE='22023';
  END IF;
  CASE p_section
  WHEN 'billing' THEN
    WITH contracts AS (
      SELECT escola_id, count(*) AS n, bool_and(valor_kz >= 0 AND ciclo IN ('anual','mensal')) AS valid,
        sum(CASE WHEN ciclo='anual' THEN valor_kz::numeric ELSE valor_kz::numeric*12 END) AS annualized
      FROM public.assinaturas WHERE status='activa' AND data_inicio <= now() GROUP BY escola_id
    )
    SELECT jsonb_build_object('mrr',CASE WHEN count(*) FILTER (WHERE n<>1 OR NOT valid)=0
      THEN round(coalesce(sum(annualized),0)/12,2) END,
      'schools',count(*),'conflicts',count(*) FILTER (WHERE n<>1 OR NOT valid),
      'received', (SELECT coalesce(sum(valor_kz::numeric),0) FROM public.pagamentos_saas
        WHERE status='confirmado' AND confirmado_em BETWEEN since_date AND now()))
    INTO result FROM contracts;
  WHEN 'academic' THEN
    WITH grouped AS MATERIALIZED (
      SELECT p.escola_id AS id,e.nome AS school,
        count(*) FILTER (WHERE p.reason_code='REMATRICULA_RECONCILIATION_REQUIRED') AS reconciliation,
        count(*) FILTER (WHERE p.reason_code='REMATRICULA_LEGACY_REVIEW_REQUIRED') AS legacy,
        min(p.created_at) AS oldest
      FROM public.servico_pedidos p JOIN public.escolas e ON e.id=p.escola_id
      WHERE p.servico_codigo='SERV_REMATRICULA' AND p.status='pending_payment'
        AND p.reason_code IN ('REMATRICULA_RECONCILIATION_REQUIRED','REMATRICULA_LEGACY_REVIEW_REQUIRED')
      GROUP BY p.escola_id,e.nome
    )
    SELECT jsonb_build_object('total',count(*),'items',(SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY oldest,id),'[]')
      FROM (SELECT * FROM grouped ORDER BY oldest,id LIMIT 25 OFFSET p_offset) page)) INTO result FROM grouped;
  WHEN 'usage' THEN
    WITH visits AS MATERIALIZED (
      SELECT actor_id,portal,entity FROM public.audit_logs WHERE command_center_source='portal_report'
        AND action='PAGE_VIEW' AND created_at BETWEEN since_date AND now()
    ), ranking AS (
      SELECT portal,entity,count(*) AS views,count(DISTINCT actor_id) AS people FROM visits
      GROUP BY portal,entity ORDER BY views DESC,portal,entity LIMIT 25
    )
    SELECT jsonb_build_object('visits',count(*),'people',count(DISTINCT actor_id),
      'ranking',(SELECT coalesce(jsonb_agg(to_jsonb(ranking) ORDER BY views DESC,portal,entity),'[]') FROM ranking),
      'desk',(SELECT jsonb_build_object('started',count(*),'closed',count(*) FILTER (WHERE status='fechado'),
        'cancelled',count(*) FILTER (WHERE status='cancelado')) FROM public.atendimentos_balcao
        WHERE iniciado_em BETWEEN since_date AND now()))
    INTO result FROM visits;
  WHEN 'infra' THEN
    SELECT jsonb_build_object('dbBytes',pg_database_size(current_database()),'blocksRead',blks_read,
      'bufferHits',blks_hit,'connections',numbackends,'resetAt',stats_reset,
      'readMs',CASE WHEN current_setting('track_io_timing')='on' THEN blk_read_time END)
    INTO result FROM pg_stat_database WHERE datname=current_database();
  ELSE RAISE EXCEPTION 'UNKNOWN_SECTION' USING ERRCODE='22023';
  END CASE;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.klasse_command_center_report(text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.klasse_command_center_report(text,integer) TO authenticated;
COMMIT;
