-- Incremental candidate: annual financial readers only. No new authority,
-- no new functions, no writer/fiscal changes, no historical migration replay.
-- The existing Radar authority checks membership, live session, password rotation,
-- school status and pedagogical restrictions. The scalar guard is evaluated once
-- per statement; the explicit tenant predicate keeps the indexable school filter.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = public, extensions, pg_catalog;

DO $preflight$
DECLARE r record; v regclass; m regclass;
BEGIN
 IF to_regprocedure('klasse_private.finance_radar_view_allowed(uuid)') IS NULL
 OR NOT has_function_privilege('authenticated','klasse_private.finance_radar_view_allowed(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'FINANCE_READ_AUTHORITY_MISSING'; END IF;
 FOR r IN SELECT * FROM (VALUES
 ('vw_financeiro_dashboard_ano','mv_financeiro_dashboard_ano','37a8d93dc5633b50e4019a52e352e398','bb832bec7bb86d6db16c9841d4abdbbd'),
 ('vw_financeiro_inadimplencia_top_ano','mv_financeiro_inadimplencia_top_ano','8875095d7a22ad829f284912600dc1b3','987b7217d7ff49d5fe1e418ed00d9799'),
 ('vw_financeiro_kpis_mes_ano','mv_financeiro_kpis_mes_ano','877f06be4f47142850e4ca60fae3e914','f31ce7564629821b6e07c5320166d6c1'),
 ('vw_pagamentos_status_ano','mv_pagamentos_status_ano','63d23a8cda7f0bcc8d337550b8c53b2f','61bc9c15219341fd61a4013e79e6d515')
 ) AS x(view_name,mv_name,view_hash,mv_hash)
 LOOP
  v := to_regclass('public.'||r.view_name);
  m := to_regclass('internal.'||r.mv_name);
  IF v IS NULL OR m IS NULL OR
   NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=v AND relkind='v' AND relowner='postgres'::regrole AND reloptions @> ARRAY['security_invoker=true']) OR
   NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=m AND relkind='m' AND relowner='postgres'::regrole) OR
   md5(pg_get_viewdef(v,false)) IS DISTINCT FROM r.view_hash OR
   md5(pg_get_viewdef(m,false)) IS DISTINCT FROM r.mv_hash
  THEN RAISE EXCEPTION 'FINANCE_READ_BASELINE_CHANGED: %',r.view_name; END IF;
  IF EXISTS (SELECT 1 FROM pg_depend d JOIN pg_rewrite w ON w.oid=d.objid AND d.classid='pg_rewrite'::regclass
    WHERE d.refobjid=m AND w.ev_class NOT IN (m,v))
  THEN RAISE EXCEPTION 'FINANCE_READ_NEW_DEPENDENCY: %',r.mv_name; END IF;
  IF NOT has_table_privilege('authenticated',v,'SELECT') OR NOT has_table_privilege('service_role',m,'SELECT')
  THEN RAISE EXCEPTION 'FINANCE_READ_ACL_CHANGED: %',r.view_name; END IF;
 END LOOP;
END $preflight$;

-- Existing materialized aggregates have no RLS. Follow the already installed
-- Radar pattern: guarded security-barrier views and no direct untrusted MV access.
CREATE OR REPLACE VIEW public.vw_financeiro_dashboard_ano
WITH (security_invoker=false,security_barrier=true) AS
 SELECT escola_id, ano_letivo_id, ano_letivo, data_referencia, total_pendente, total_pago, total_inadimplente, mensalidades_inadimplentes, mensalidades_total, mensalidades_em_dia, mensalidades_pendentes, mensalidades_ativas, mensalidades_com_pagamento, alunos_inadimplentes, alunos_em_dia, sync_status, sync_updated_at
 FROM internal.mv_financeiro_dashboard_ano
 WHERE escola_id = (SELECT public.current_tenant_escola_id())
 AND (SELECT klasse_private.finance_radar_view_allowed(public.current_tenant_escola_id()));

CREATE OR REPLACE VIEW public.vw_financeiro_inadimplencia_top_ano
WITH (security_invoker=false,security_barrier=true) AS
 SELECT escola_id, ano_letivo_id, ano_letivo, aluno_id, aluno_nome, valor_em_atraso, dias_em_atraso
 FROM internal.mv_financeiro_inadimplencia_top_ano
 WHERE escola_id = (SELECT public.current_tenant_escola_id())
 AND (SELECT klasse_private.finance_radar_view_allowed(public.current_tenant_escola_id()));

CREATE OR REPLACE VIEW public.vw_financeiro_kpis_mes_ano
WITH (security_invoker=false,security_barrier=true) AS
 SELECT escola_id, ano_letivo_id, ano_letivo, mes_ref, previsto_total, pago_competencia_total, realizado_total, inadimplencia_total
 FROM internal.mv_financeiro_kpis_mes_ano
 WHERE escola_id = (SELECT public.current_tenant_escola_id())
 AND (SELECT klasse_private.finance_radar_view_allowed(public.current_tenant_escola_id()));

CREATE OR REPLACE VIEW public.vw_pagamentos_status_ano
WITH (security_invoker=false,security_barrier=true) AS
 SELECT escola_id, ano_letivo_id, ano_letivo, status, total
 FROM internal.mv_pagamentos_status_ano
 WHERE escola_id = (SELECT public.current_tenant_escola_id())
 AND (SELECT klasse_private.finance_radar_view_allowed(public.current_tenant_escola_id()));

DO $acl$
DECLARE r record; cols text; v regclass; m regclass;
BEGIN
 FOR r IN SELECT * FROM (VALUES
 ('vw_financeiro_dashboard_ano','mv_financeiro_dashboard_ano'),
 ('vw_financeiro_inadimplencia_top_ano','mv_financeiro_inadimplencia_top_ano'),
 ('vw_financeiro_kpis_mes_ano','mv_financeiro_kpis_mes_ano'),
 ('vw_pagamentos_status_ano','mv_pagamentos_status_ano')
 ) AS x(view_name,mv_name)
 LOOP
  v := to_regclass('public.'||r.view_name);
  m := to_regclass('internal.'||r.mv_name);
  EXECUTE format('REVOKE ALL ON %s FROM PUBLIC, anon',v);
  EXECUTE format('REVOKE SELECT ON %s FROM PUBLIC, anon, authenticated',m);
  SELECT string_agg(quote_ident(attname),',' ORDER BY attnum) INTO cols
    FROM pg_attribute WHERE attrelid=m AND attnum>0 AND NOT attisdropped;
  EXECUTE format('REVOKE SELECT (%s) ON %s FROM PUBLIC, anon, authenticated',cols,m);
  SELECT string_agg(quote_ident(attname),',' ORDER BY attnum) INTO cols
    FROM pg_attribute WHERE attrelid=v AND attnum>0 AND NOT attisdropped;
  EXECUTE format('REVOKE SELECT (%s) ON %s FROM PUBLIC, anon',cols,v);
  IF has_any_column_privilege('authenticated',m,'SELECT') OR
     has_any_column_privilege('anon',m,'SELECT') OR
     has_any_column_privilege('anon',v,'SELECT') OR
     NOT has_table_privilege('authenticated',v,'SELECT') OR
     NOT has_table_privilege('service_role',m,'SELECT')
  THEN RAISE EXCEPTION 'FINANCE_READ_ACL_POSTCONDITION_FAILED: %',r.view_name; END IF;
 END LOOP;
END $acl$;
NOTIFY pgrst,'reload schema';
COMMIT;
