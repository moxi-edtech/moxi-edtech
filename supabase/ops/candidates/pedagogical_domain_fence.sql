-- Incremental deny layer, not a grant. The existing canonical writers and
-- legacy policies remain unchanged. Requires complete domain review before rollout.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Identify the actual actor from live profile/membership records, not JWT role
-- or client metadata. A legitimate non-pedagogical membership in another
-- school retains its existing (not expanded) authorization.
-- Fast path: one initplan per SQL statement for all legacy actors.
CREATE FUNCTION klasse_private.is_pedagogical_principal()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $principal$
 SELECT auth.uid() IS NOT NULL AND (
  EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL AND p.role::text='diretor_pedagogico')
  OR EXISTS(SELECT 1 FROM public.escola_users m WHERE m.user_id=auth.uid() AND m.tenant_type='k12' AND m.papel='diretor_pedagogico'))
$principal$;
REVOKE ALL ON FUNCTION klasse_private.is_pedagogical_principal() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.is_pedagogical_principal() TO authenticated;

CREATE FUNCTION klasse_private.pedagogical_domain_restricted(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $scope$
 SELECT auth.uid() IS NOT NULL AND (
   EXISTS(SELECT 1 FROM public.escola_users m WHERE m.user_id=auth.uid()
     AND m.tenant_type='k12' AND m.papel='diretor_pedagogico' AND m.escola_id=p_school)
   OR (
     (EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL AND p.role::text='diretor_pedagogico')
      OR EXISTS(SELECT 1 FROM public.escola_users m WHERE m.user_id=auth.uid() AND m.tenant_type='k12' AND m.papel='diretor_pedagogico'))
     AND NOT EXISTS(SELECT 1 FROM public.escola_users m WHERE m.user_id=auth.uid() AND m.escola_id=p_school AND m.papel<>'diretor_pedagogico')
   )
 )
$scope$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_domain_restricted(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_domain_restricted(uuid) TO authenticated;

-- Explicitly reviewed school-keyed financial tables. Fail closed if a
-- relation or its RLS contract differs; no automatic pattern grants.
DO $fence$
DECLARE rel text; target regclass;
BEGIN
 FOREACH rel IN ARRAY ARRAY[
 'pagamentos','mensalidades','pagamento_intents','pagamentos_saas',
 'financeiro_agregados_familiares','financeiro_campanhas_cobranca','financeiro_cobranca_cases',
 'financeiro_cobranca_events','financeiro_cobrancas','financeiro_contratos','financeiro_estornos',
 'financeiro_fiscal_links','financeiro_itens','financeiro_lancamentos','financeiro_ledger',
 'financeiro_pagamento_alocacoes','financeiro_pagamento_reversoes','financeiro_politicas_desconto_familiar',
 'financeiro_recibo_alocacoes','financeiro_reconciliacoes_mensalidades','financeiro_tabelas',
 'financeiro_templates_cobranca','financeiro_templates_mensagem','financeiro_titulos',
 'financeiro_transacoes_importadas','notificacoes_pagamento_admin'] LOOP
  target:=to_regclass('public.'||rel);
  IF target IS NULL OR NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=target AND c.relrowsecurity)
   OR NOT EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=target AND a.attname='escola_id' AND a.atttypid='uuid'::regtype AND NOT a.attisdropped)
  THEN RAISE EXCEPTION 'PEDAGOGICAL_FENCE_REQUIRES_RLS: %',rel; END IF;
  EXECUTE format('CREATE POLICY pedagogical_domain_fence ON %s AS RESTRICTIVE FOR ALL TO authenticated USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END) WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END)',target);
 END LOOP;
 -- No direct administrative membership or enrolment mutations. SELECT
 -- remains governed by the existing academic/identity readers.
 FOREACH rel IN ARRAY ARRAY['matriculas','escola_users','escola_administradores'] LOOP
  target:=to_regclass('public.'||rel);
  IF target IS NULL OR NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=target AND c.relrowsecurity) THEN
   RAISE EXCEPTION 'PEDAGOGICAL_FENCE_REQUIRES_RLS: %',rel;
  END IF;
  EXECUTE format('CREATE POLICY pedagogical_insert_fence ON %s AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END)',target);
  EXECUTE format('CREATE POLICY pedagogical_update_fence ON %s AS RESTRICTIVE FOR UPDATE TO authenticated USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END) WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END)',target);
  EXECUTE format('CREATE POLICY pedagogical_delete_fence ON %s AS RESTRICTIVE FOR DELETE TO authenticated USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END)',target);
 END LOOP;
END $fence$;
-- Keep legitimate self-service profile changes; never allow a pedagogical
-- actor to change another identity's profile/credential aliases directly.
CREATE POLICY pedagogical_profile_update_fence ON public.profiles AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (user_id=auth.uid() OR CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END)
 WITH CHECK (user_id=auth.uid() OR CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END);
NOTIFY pgrst,'reload schema';
COMMIT;
