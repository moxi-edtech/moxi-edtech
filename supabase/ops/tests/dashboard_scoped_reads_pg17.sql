\set ON_ERROR_STOP on
-- Disposable PostgreSQL 17 fixture. Do not run against production.
CREATE SCHEMA auth;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.uid',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.school',true),'')::uuid $$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
BEGIN RETURN $1=public.current_tenant_escola_id() AND current_setting('fixture.role',true)='admin'; END $$;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('fixture.role',true)='super' $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('fixture.role',true)<>'revoked' $$;
CREATE FUNCTION public.has_access_to_escola_fast(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT $1=public.current_tenant_escola_id() OR public.is_super_admin() $$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY);
CREATE TABLE public.anos_letivos(escola_id uuid,ano integer,ativo boolean);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid,usuario_auth_id uuid,profile_id uuid);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,ano_letivo integer);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,turma_id uuid,status text);
CREATE TABLE public.escola_users(escola_id uuid,papel text);
CREATE TABLE public.notas(id uuid PRIMARY KEY,escola_id uuid,matricula_id uuid);
CREATE TABLE public.mensalidades(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,ano_letivo text,status text,data_vencimento date);
ALTER TABLE public.mensalidades ENABLE ROW LEVEL SECURITY;
CREATE POLICY mensalidades_select ON public.mensalidades FOR SELECT USING (
 ((escola_id=public.current_tenant_escola_id()) AND (public.user_has_role_in_school(escola_id,ARRAY['admin_escola','secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin','staff_admin']) OR EXISTS(
 SELECT 1 FROM public.alunos a WHERE a.id=mensalidades.aluno_id AND a.escola_id=mensalidades.escola_id AND (a.usuario_auth_id=(SELECT auth.uid()) OR a.profile_id=(SELECT auth.uid()))))) OR public.is_super_admin());
CREATE POLICY klasse_live_session_guard ON public.mensalidades AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.klasse_auth_session_live())) WITH CHECK ((SELECT public.klasse_auth_session_live()));
-- Other table policies model school isolation and retain per-role RLS on the invoker views.
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['anos_letivos','alunos','turmas','matriculas','escola_users','notas'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY tenant ON public.%I FOR SELECT TO authenticated USING (escola_id=public.current_tenant_escola_id() OR public.is_super_admin())',t);
 END LOOP;
END $$;
ALTER TABLE public.escolas ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON public.escolas FOR SELECT TO authenticated USING (id=public.current_tenant_escola_id() OR public.is_super_admin());
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
INSERT INTO public.escolas VALUES('10000000-0000-0000-0000-000000000001'),('10000000-0000-0000-0000-000000000002'),('10000000-0000-0000-0000-000000000003');
INSERT INTO public.anos_letivos SELECT id,2026,true FROM public.escolas WHERE id<>'10000000-0000-0000-0000-000000000003';
INSERT INTO public.anos_letivos SELECT id,2025,false FROM public.escolas;
INSERT INTO public.alunos VALUES
 ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',NULL),
 ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001',NULL,'30000000-0000-0000-0000-000000000002'),
 ('20000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000002',NULL,NULL);
INSERT INTO public.turmas SELECT gen_random_uuid(),id,2026 FROM public.escolas;
INSERT INTO public.matriculas SELECT gen_random_uuid(),a.escola_id,a.id,t.id,'ativa' FROM public.alunos a JOIN public.turmas t USING(escola_id);
INSERT INTO public.notas SELECT gen_random_uuid(),escola_id,id FROM public.matriculas;
INSERT INTO public.escola_users SELECT id,'professor' FROM public.escolas;
INSERT INTO public.mensalidades SELECT gen_random_uuid(),a.escola_id,a.id,CASE WHEN i%4=0 THEN '2025' ELSE '2026' END,
 (ARRAY['pago','pago_parcial','pendente','atrasado','parcial','isento',NULL])[1+i%7],
 CASE WHEN i%2=0 THEN current_date-1 ELSE current_date+1 END FROM public.alunos a CROSS JOIN generate_series(1,10000) i;
CREATE VIEW public.vw_mensalidades_operacional_status_ano_ativo WITH(security_invoker=true) AS
 SELECT m.escola_id,CASE WHEN coalesce(m.status,'')=ANY(ARRAY['pago','pago_parcial']) THEN 'pago'
 WHEN coalesce(m.status,'')=ANY(ARRAY['pendente','parcial','atrasado']) AND m.data_vencimento<current_date THEN 'inadimplente'
 WHEN coalesce(m.status,'')=ANY(ARRAY['pendente','parcial','atrasado']) THEN 'pendente' ELSE 'outros' END AS status_operacional,
 count(*)::integer AS total FROM public.mensalidades m JOIN public.anos_letivos al ON al.escola_id=m.escola_id AND al.ativo=true AND m.ano_letivo=al.ano::text GROUP BY 1,2;
CREATE VIEW public.vw_admin_dashboard_counts WITH(security_invoker=true) AS
 SELECT e.id AS escola_id,coalesce(a.total,0)::integer AS alunos_ativos,coalesce(t.total,0)::integer AS turmas_total,coalesce(p.total,0)::integer AS professores_total,coalesce(n.total,0)::integer AS avaliacoes_total
 FROM public.escolas e LEFT JOIN public.anos_letivos al ON al.escola_id=e.id AND al.ativo=true
 LEFT JOIN (SELECT m.escola_id,t.ano_letivo,count(DISTINCT m.aluno_id) total FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id WHERE m.status=ANY(ARRAY['ativa','ativo','active']) GROUP BY 1,2) a ON a.escola_id=e.id AND a.ano_letivo=al.ano
 LEFT JOIN (SELECT escola_id,ano_letivo,count(*) total FROM public.turmas GROUP BY 1,2)t ON t.escola_id=e.id AND t.ano_letivo=al.ano
 LEFT JOIN (SELECT escola_id,count(*) total FROM public.escola_users WHERE papel='professor' GROUP BY 1)p ON p.escola_id=e.id
 LEFT JOIN (SELECT m.escola_id,t.ano_letivo,count(n.id) total FROM public.notas n JOIN public.matriculas m ON m.id=n.matricula_id JOIN public.turmas t ON t.id=m.turma_id GROUP BY 1,2)n ON n.escola_id=e.id AND n.ano_letivo=al.ano;
GRANT SELECT ON public.vw_admin_dashboard_counts,public.vw_mensalidades_operacional_status_ano_ativo TO authenticated;
CREATE FUNCTION public.fixture_snapshot(p_role text,p_uid uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE result jsonb;
BEGIN
 PERFORM set_config('fixture.role',p_role,false);
 PERFORM set_config('fixture.uid',p_uid::text,false);
 PERFORM set_config('fixture.school','10000000-0000-0000-0000-000000000001',false);
 SELECT jsonb_build_object('rows',(SELECT count(*) FROM public.mensalidades),'counts',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.escola_id) FROM public.vw_admin_dashboard_counts c),'status',(SELECT jsonb_agg(to_jsonb(m) ORDER BY m.escola_id,m.status_operacional) FROM public.vw_mensalidades_operacional_status_ano_ativo m)) INTO result;
 RETURN result;
END $$;
CREATE TEMP TABLE expected(role text,uid uuid,snapshot jsonb);
GRANT SELECT,INSERT ON expected TO authenticated;
SET ROLE authenticated;
INSERT INTO expected SELECT role,uid,public.fixture_snapshot(role,uid) FROM (VALUES ('admin','30000000-0000-0000-0000-000000000004'::uuid),('student','30000000-0000-0000-0000-000000000001'::uuid),('student','30000000-0000-0000-0000-000000000002'::uuid),('foreign','30000000-0000-0000-0000-000000000003'::uuid),('super','30000000-0000-0000-0000-000000000004'::uuid),('revoked','30000000-0000-0000-0000-000000000004'::uuid)) c(role,uid);
SELECT public.fixture_snapshot('admin','30000000-0000-0000-0000-000000000004');
EXPLAIN (ANALYZE,BUFFERS) SELECT * FROM public.vw_mensalidades_operacional_status_ano_ativo WHERE escola_id='10000000-0000-0000-0000-000000000001';
RESET ROLE;
\ir ../../migrations/20280127000600_dashboard_scoped_reads.sql
ANALYZE public.mensalidades;
SET ROLE authenticated;
DO $$ DECLARE r record; actual jsonb; v jsonb; BEGIN
 FOR r IN SELECT * FROM expected LOOP
 actual:=public.fixture_snapshot(r.role,r.uid);
 IF actual IS DISTINCT FROM r.snapshot THEN RAISE EXCEPTION 'FAIL parity for %: % / %',r.role,actual,r.snapshot; END IF;
 END LOOP;
 PERFORM public.fixture_snapshot('admin','30000000-0000-0000-0000-000000000004');
 v:=public.klasse_dashboard_core_v1('10000000-0000-0000-0000-000000000001');
 IF v->'counts'->>'alunos_ativos'<>'2' OR jsonb_array_length(v->'mensalidades_status')<>4 THEN RAISE EXCEPTION 'FAIL core %',v; END IF;
 BEGIN
 PERFORM public.klasse_dashboard_core_v1('10000000-0000-0000-0000-000000000002');
 RAISE EXCEPTION 'FAIL cross tenant';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.fixture_snapshot('revoked','30000000-0000-0000-0000-000000000004');
 BEGIN
 PERFORM public.klasse_dashboard_core_v1('10000000-0000-0000-0000-000000000001');
 RAISE EXCEPTION 'FAIL revoked RPC access';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.fixture_snapshot('admin','30000000-0000-0000-0000-000000000004');
 RAISE NOTICE 'OK: parity for six profiles, live session restriction and scoped RPC';
END $$;
EXPLAIN (ANALYZE,BUFFERS) SELECT * FROM public.vw_mensalidades_operacional_status_ano_ativo WHERE escola_id='10000000-0000-0000-0000-000000000001';
RESET ROLE;
