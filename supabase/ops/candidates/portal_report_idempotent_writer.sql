-- Forward-only; reuse the installed navigation bucket and audit stream.
-- Install and verify before publishing the API. No changes to audit table or RLS.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

CREATE FUNCTION public.klasse_record_portal_report_v1(
  p_actor_id uuid, p_escola_id uuid, p_portal text, p_entity text, p_actor_role text
) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = pg_catalog
AS $$
  WITH inserted AS (
    INSERT INTO public.audit_logs(
      escola_id, portal, acao, action, tabela, entity, entity_id,
      details, user_id, actor_id, actor_role, command_center_source
    ) VALUES (
      p_escola_id, p_portal, 'PAGE_VIEW', 'PAGE_VIEW', p_entity, p_entity, NULL,
      '{"source":"client_reported"}'::jsonb, p_actor_id, p_actor_id, p_actor_role, 'portal_report'
    )
    ON CONFLICT (actor_id, escola_id, portal, entity,
      (date_bin(interval '5 minutes', created_at, timestamptz '2000-01-01 00:00:00+00')))
      WHERE command_center_source = 'portal_report'
    DO NOTHING
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM inserted);
$$;

REVOKE ALL ON FUNCTION public.klasse_record_portal_report_v1(uuid,uuid,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_record_portal_report_v1(uuid,uuid,text,text,text)
  TO service_role;
COMMIT;
