BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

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
  IF TG_OP = 'UPDATE' AND OLD.command_center_source IS NOT NULL AND current_user <> 'service_role' THEN
    RAISE EXCEPTION 'AUDIT_SOURCE_IMMUTABLE' USING ERRCODE='42501';
  END IF;
  IF NEW.command_center_source = 'portal_report' AND (NEW.actor_id IS NULL OR NEW.action IS DISTINCT FROM 'PAGE_VIEW' OR NEW.portal IS NULL OR NEW.portal NOT IN ('admin_escola','secretaria','financeiro','professor','aluno','super_admin') OR NEW.entity IS NULL OR NEW.created_at IS NULL) THEN
    RAISE EXCEPTION 'INVALID_PORTAL_REPORT' USING ERRCODE='22023';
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
-- One validated navigation report per user, tenant, portal, page and UTC 5-minute bucket.
CREATE UNIQUE INDEX IF NOT EXISTS audit_logs_cc_portal_bucket
  ON public.audit_logs(actor_id,escola_id,portal,entity,(date_bin(interval '5 minutes',created_at,timestamptz '2000-01-01 00:00:00+00')))
  NULLS NOT DISTINCT WHERE command_center_source='portal_report';
CREATE INDEX IF NOT EXISTS servico_pedidos_cc_reconciliation ON public.servico_pedidos(escola_id,reason_code,created_at)
  WHERE servico_codigo='SERV_REMATRICULA' AND status='pending_payment'
  AND reason_code IN ('REMATRICULA_RECONCILIATION_REQUIRED','REMATRICULA_LEGACY_REVIEW_REQUIRED');
CREATE INDEX IF NOT EXISTS atendimento_cc_inicio ON public.atendimentos_balcao(iniciado_em);
CREATE INDEX IF NOT EXISTS pagamentos_saas_cc_confirmado ON public.pagamentos_saas(confirmado_em) WHERE status='confirmado';

CREATE OR REPLACE FUNCTION public.klasse_command_center_report(p_section text, p_offset integer DEFAULT 0, p_days integer DEFAULT 30)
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
  IF p_days IS NULL OR p_days NOT IN (1,7,30) OR (p_section <> 'usage' AND p_days <> 30) OR (p_section <> 'academic' AND p_offset <> 0) THEN
    RAISE EXCEPTION 'INVALID_REPORT_FILTER' USING ERRCODE='22023';
  END IF;
  CASE p_section
  WHEN 'billing' THEN
    WITH active AS MATERIALIZED (
      SELECT escola_id, valor_kz, ciclo, data_inicio, data_renovacao,
        (escola_id IS NOT NULL AND valor_kz > 0 AND ciclo IN ('anual','mensal')
          AND data_inicio <= now() AND data_renovacao >= data_inicio) IS TRUE AS valid
      FROM public.assinaturas WHERE status='activa'
    ), contracts AS (
      SELECT escola_id, count(*) AS n, count(*) FILTER (WHERE NOT valid) AS invalid,
        count(*) FILTER (WHERE data_renovacao < now()) AS overdue,
        count(*) FILTER (WHERE data_renovacao IS NULL) AS renewal_unknown,
        sum(CASE WHEN ciclo='anual' THEN valor_kz::numeric ELSE valor_kz::numeric*12 END) AS annualized
      FROM active GROUP BY escola_id
    ), received AS (
      SELECT sum(p.valor_kz::numeric) AS amount,
        count(*) FILTER (WHERE p.valor_kz IS NULL OR p.valor_kz < 0 OR a.id IS NULL OR a.escola_id IS DISTINCT FROM p.escola_id) AS conflicts
      FROM public.pagamentos_saas p LEFT JOIN public.assinaturas a ON a.id=p.assinatura_id
      WHERE p.status='confirmado' AND p.confirmado_em BETWEEN since_date AND now()
    )
    SELECT jsonb_build_object(
      'mrr',CASE WHEN count(*) FILTER (WHERE n<>1 OR invalid>0)=0 AND coalesce(sum(annualized),0)<=9007199254740991
        THEN round(coalesce(sum(annualized),0)/12,2) END,
      'schools',count(*),'conflicts',count(*) FILTER (WHERE n<>1 OR invalid>0),
      'activeContracts',coalesce(sum(n),0),
      'pendingContracts',(SELECT count(*) FROM public.assinaturas WHERE status='pendente'),
      'overdueContracts',CASE WHEN coalesce(sum(renewal_unknown),0)=0 THEN coalesce(sum(overdue),0) END,
      'invalidActiveContracts',coalesce(sum(invalid),0),
      'duplicateActiveSchools',count(*) FILTER (WHERE n>1),
      'received',(SELECT CASE WHEN conflicts=0 AND coalesce(amount,0)<=9007199254740991 THEN coalesce(amount,0) END FROM received),
      'receiptConflicts',(SELECT conflicts FROM received))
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
    since_date := now() - make_interval(days => p_days);
    WITH visits AS MATERIALIZED (
      SELECT actor_id,portal,entity,created_at FROM public.audit_logs WHERE command_center_source='portal_report'
        AND action='PAGE_VIEW' AND actor_id IS NOT NULL AND created_at BETWEEN since_date AND now()
    ), ranking AS (
      SELECT portal,entity,count(*) AS views,count(DISTINCT actor_id) AS people FROM visits
      GROUP BY portal,entity ORDER BY views DESC,portal,entity LIMIT 25
    )
    SELECT jsonb_build_object('visits',count(*),'people',count(DISTINCT actor_id),
      'periodDays',p_days,'firstReportAt',min(created_at),
      'ranking',(SELECT coalesce(jsonb_agg(to_jsonb(ranking) ORDER BY views DESC,portal,entity),'[]') FROM ranking),
      'desk',(SELECT jsonb_build_object('started',count(*),'closed',count(*) FILTER (WHERE status='fechado'),
        'cancelled',count(*) FILTER (WHERE status='cancelado'),
        'open',count(*) FILTER (WHERE status IN ('aberto','em_atendimento'))) FROM public.atendimentos_balcao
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
REVOKE ALL ON FUNCTION public.klasse_command_center_report(text,integer,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.klasse_command_center_report(text,integer,integer) TO authenticated;
COMMIT;
