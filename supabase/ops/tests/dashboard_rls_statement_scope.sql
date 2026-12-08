-- Run only with the migration inserted at the marker, in an empty synthetic
-- PostgreSQL 17 homologation project. This transaction always rolls back.
BEGIN;
SET LOCAL statement_timeout='30s';
CREATE TEMP TABLE fixture AS SELECT eu.user_id,eu.escola_id AS own_school,(SELECT id FROM public.escolas WHERE id<>eu.escola_id ORDER BY id LIMIT 1) AS other_school,gen_random_uuid() AS session_id FROM public.escola_users eu JOIN auth.users u ON u.id=eu.user_id WHERE eu.papel='secretaria' AND u.deleted_at IS NULL LIMIT 1;
DO $setup$ DECLARE f record; y record; a uuid; BEGIN
 SELECT * INTO STRICT f FROM fixture;
 IF (SELECT count(*) FROM public.mensalidades)<>0 OR (SELECT count(*) FROM public.alunos)<>0 THEN RAISE EXCEPTION 'Run on empty synthetic homologation only'; END IF;
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(f.session_id,f.user_id,now(),now());
 FOR y IN SELECT escola_id,ano FROM public.anos_letivos WHERE ativo AND escola_id IN (f.own_school,f.other_school) LOOP
  INSERT INTO public.alunos(escola_id,nome) VALUES(y.escola_id,'QA Infra synthetic') RETURNING id INTO a;
  INSERT INTO public.mensalidades(escola_id,aluno_id,ano_letivo,valor,valor_previsto,data_vencimento,status) VALUES
  (y.escola_id,a,y.ano::text,100,100,current_date-1,'pendente'),
  (y.escola_id,a,y.ano::text,100,100,current_date+1,'pendente'),
  (y.escola_id,a,(y.ano-1)::text,100,100,current_date-60,'pendente');
 END LOOP;
END $setup$;
GRANT SELECT ON fixture TO authenticated;
CREATE TEMP TABLE before_rows (result jsonb);
GRANT SELECT,INSERT ON before_rows TO authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',user_id,'session_id',session_id,'escola_id',own_school)::text,true) FROM fixture;
SET LOCAL ROLE authenticated;
DO $before$ DECLARE f record; BEGIN
 SELECT * INTO STRICT f FROM fixture;
 IF NOT public.klasse_auth_session_live() THEN RAISE EXCEPTION 'fixture session not live'; END IF;
 IF (SELECT count(*) FROM public.mensalidades WHERE escola_id=f.own_school)<>3 OR EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=f.other_school) THEN RAISE EXCEPTION 'fixture scope invalid'; END IF;
 IF (SELECT sum(total) FROM public.vw_mensalidades_operacional_status_ano_ativo WHERE escola_id=f.own_school)<>2 THEN RAISE EXCEPTION 'fixture active year invalid'; END IF;
 INSERT INTO before_rows SELECT jsonb_build_object('fees',(SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM public.mensalidades m),'status',(SELECT jsonb_agg(to_jsonb(v) ORDER BY escola_id,status_operacional) FROM public.vw_mensalidades_operacional_status_ano_ativo v),'counts',(SELECT jsonb_agg(to_jsonb(v) ORDER BY escola_id) FROM public.vw_admin_dashboard_counts v));
END $before$;
RESET ROLE;

-- @INCREMENTAL_MIGRATION@

DO $check$ BEGIN
 IF (SELECT qual FROM pg_policies WHERE schemaname='public' AND tablename='mensalidades' AND policyname='mensalidades_select') NOT LIKE '%user_has_role_in_school(current_tenant_escola_id(),%' THEN
   RAISE EXCEPTION 'Optimized policy not installed in test transaction';
 END IF;
END $check$;
SET LOCAL ROLE authenticated;
DO $after$ DECLARE f record; r jsonb; b jsonb; BEGIN
 SELECT * INTO STRICT f FROM fixture; SELECT result INTO STRICT b FROM before_rows;
 SELECT jsonb_build_object('fees',(SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM public.mensalidades m),'status',(SELECT jsonb_agg(to_jsonb(v) ORDER BY escola_id,status_operacional) FROM public.vw_mensalidades_operacional_status_ano_ativo v),'counts',(SELECT jsonb_agg(to_jsonb(v) ORDER BY escola_id) FROM public.vw_admin_dashboard_counts v)) INTO r;
 IF r IS DISTINCT FROM b THEN RAISE EXCEPTION 'parity failed'; END IF;
 IF EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=f.other_school) THEN RAISE EXCEPTION 'tenant leak'; END IF;
END $after$;
RESET ROLE;
DELETE FROM auth.sessions WHERE id=(SELECT session_id FROM fixture);
SET LOCAL ROLE authenticated;
DO $revoked$ BEGIN IF EXISTS(SELECT 1 FROM public.mensalidades) THEN RAISE EXCEPTION 'revoked session can read fees'; END IF; END $revoked$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: own and other school synthetic fees; active-year parity; both views; revoked session; rollback' AS result;
