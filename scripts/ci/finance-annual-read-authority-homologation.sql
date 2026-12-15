-- Run only on disposable/homologation data inside the SAME transaction as
-- the candidate, replacing its COMMIT with these assertions + ROLLBACK.
-- Simulated JWT claims and transactional session rows are NOT signed JWT E2E.
REFRESH MATERIALIZED VIEW internal.mv_financeiro_dashboard_ano;
REFRESH MATERIALIZED VIEW internal.mv_financeiro_inadimplencia_top_ano;
REFRESH MATERIALIZED VIEW internal.mv_financeiro_kpis_mes_ano;
REFRESH MATERIALIZED VIEW internal.mv_pagamentos_status_ano;
DO $assert$
DECLARE r record; other_school uuid; sid uuid; actual boolean; tested_finance int:=0; tested_negative int:=0; n bigint;
BEGIN
 FOR r IN SELECT eu.user_id,eu.escola_id,eu.papel FROM public.escola_users eu
   JOIN public.escolas e ON e.id=eu.escola_id
   JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL
   WHERE eu.tenant_type='k12' AND e.status='ativa'
   AND eu.papel IN ('admin_financeiro','aluno','professor')
   ORDER BY eu.escola_id,eu.papel
 LOOP
  sid:=gen_random_uuid();
  INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after)
   VALUES(sid,r.user_id,clock_timestamp(),clock_timestamp(),now()+interval '10 minutes');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',r.user_id,'role','authenticated','escola_id',r.escola_id,'session_id',sid)::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  actual:=klasse_private.finance_radar_view_allowed(r.escola_id);
  IF actual IS DISTINCT FROM (r.papel='admin_financeiro') THEN
   RAISE EXCEPTION 'ROLE_GUARD_FAILED: %',r.papel;
  END IF;
  SELECT count(*) INTO n FROM public.vw_financeiro_dashboard_ano WHERE escola_id<>r.escola_id OR r.papel<>'admin_financeiro';
  IF n<>0 THEN RAISE EXCEPTION 'UNAUTHORIZED_VIEW_ROWS: vw_financeiro_dashboard_ano'; END IF;
  BEGIN
   PERFORM 1 FROM internal.mv_financeiro_dashboard_ano LIMIT 1;
   RAISE EXCEPTION 'DIRECT_MV_READ_ALLOWED: mv_financeiro_dashboard_ano';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT count(*) INTO n FROM public.vw_financeiro_inadimplencia_top_ano WHERE escola_id<>r.escola_id OR r.papel<>'admin_financeiro';
  IF n<>0 THEN RAISE EXCEPTION 'UNAUTHORIZED_VIEW_ROWS: vw_financeiro_inadimplencia_top_ano'; END IF;
  BEGIN
   PERFORM 1 FROM internal.mv_financeiro_inadimplencia_top_ano LIMIT 1;
   RAISE EXCEPTION 'DIRECT_MV_READ_ALLOWED: mv_financeiro_inadimplencia_top_ano';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT count(*) INTO n FROM public.vw_financeiro_kpis_mes_ano WHERE escola_id<>r.escola_id OR r.papel<>'admin_financeiro';
  IF n<>0 THEN RAISE EXCEPTION 'UNAUTHORIZED_VIEW_ROWS: vw_financeiro_kpis_mes_ano'; END IF;
  BEGIN
   PERFORM 1 FROM internal.mv_financeiro_kpis_mes_ano LIMIT 1;
   RAISE EXCEPTION 'DIRECT_MV_READ_ALLOWED: mv_financeiro_kpis_mes_ano';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT count(*) INTO n FROM public.vw_pagamentos_status_ano WHERE escola_id<>r.escola_id OR r.papel<>'admin_financeiro';
  IF n<>0 THEN RAISE EXCEPTION 'UNAUTHORIZED_VIEW_ROWS: vw_pagamentos_status_ano'; END IF;
  BEGIN
   PERFORM 1 FROM internal.mv_pagamentos_status_ano LIMIT 1;
   RAISE EXCEPTION 'DIRECT_MV_READ_ALLOWED: mv_pagamentos_status_ano';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  EXECUTE 'RESET ROLE';
  IF actual THEN tested_finance:=tested_finance+1; ELSE tested_negative:=tested_negative+1; END IF;
  SELECT id INTO other_school FROM public.escolas WHERE id<>r.escola_id AND status='ativa' AND NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=escolas.id AND eu.user_id=r.user_id) LIMIT 1;
  IF other_school IS NOT NULL THEN
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',r.user_id,'role','authenticated','escola_id',other_school,'session_id',sid)::text,true);
   EXECUTE 'SET LOCAL ROLE authenticated';
   IF klasse_private.finance_radar_view_allowed(other_school) THEN RAISE EXCEPTION 'FOREIGN_SCHOOL_ALLOWED'; END IF;
   EXECUTE 'RESET ROLE';
  END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',r.user_id,'role','authenticated','escola_id',r.escola_id,'session_id',gen_random_uuid())::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF klasse_private.finance_radar_view_allowed(r.escola_id) THEN RAISE EXCEPTION 'STALE_SESSION_ALLOWED'; END IF;
  EXECUTE 'RESET ROLE';
 END LOOP;
 IF tested_finance<2 OR tested_negative<2 THEN RAISE EXCEPTION 'INSUFFICIENT_AUTHORIZATION_FIXTURES'; END IF;
END $assert$;
SELECT 'PASS: SQL guard, cross-tenant claims, stale sessions, raw MV ACL, public view queries; empty data fixtures do not prove positive row visibility' AS result;
