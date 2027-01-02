-- REVIEW CANDIDATE, after 20280326000200_fiscal_provider_worker_leases_sandbox.sql.
-- The hosted executor uses the service API instead of a database address. Claim and complete already
-- exist as functions; this is the read between them.
BEGIN;
-- The executor may read only an operation that is leased right now, with its own lease.
CREATE FUNCTION public.fiscal_provider_load_sandbox(p_operation uuid,p_fencing_token bigint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT jsonb_build_object('operation_id',o.id,'idempotency_key',o.idempotency_key,'document_type',o.document_type,
    'request_payload',o.request_payload,'empresa_id',c.empresa_id,'connection_id',c.id,'provider_code',c.provider_code,
    'environment',c.environment,'status',c.status,'capabilities',g.capabilities)
  FROM public.fiscal_operation_processing w
  JOIN public.fiscal_operations o ON o.id=w.operation_id
  JOIN public.fiscal_provider_connections c ON c.empresa_id=o.empresa_id AND c.id=o.connection_id
  JOIN public.fiscal_provider_plugs g ON g.code=c.provider_code
  WHERE w.operation_id=p_operation AND w.status='leased' AND w.fencing_token=p_fencing_token
$$;

REVOKE ALL ON FUNCTION public.fiscal_provider_load_sandbox(uuid,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_provider_load_sandbox(uuid,bigint) TO service_role;
COMMIT;
