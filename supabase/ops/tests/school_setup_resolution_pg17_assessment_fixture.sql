-- Synthetic policies for the disposable schema; never a hosted RLS claim.
ALTER TABLE public.calendario_avaliacoes ADD COLUMN prova_id uuid;
ALTER TABLE public.calendario_avaliacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendario_avaliacoes_auditoria ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON public.calendario_avaliacoes TO authenticated;
GRANT SELECT ON public.calendario_avaliacoes_auditoria TO authenticated;
GRANT SELECT ON public.periodos_letivos TO authenticated;
CREATE POLICY fixture_calendar_admin ON public.calendario_avaliacoes FOR ALL TO authenticated
 USING(escola_id=public.current_tenant_escola_id() AND public.user_has_role_in_school(escola_id,ARRAY['admin_escola','admin_financeiro','secretaria']))
 WITH CHECK(escola_id=public.current_tenant_escola_id() AND public.user_has_role_in_school(escola_id,ARRAY['admin_escola','admin_financeiro','secretaria']));
CREATE POLICY fixture_calendar_audit ON public.calendario_avaliacoes_auditoria FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
