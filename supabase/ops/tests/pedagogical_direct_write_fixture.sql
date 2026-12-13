-- Reduced schema: policy semantics, not complete production writer contracts.
DO $$ DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['planos_aula','configuracoes_escola','configuracoes_pedagogicas','pautas_lote_jobs'] LOOP
    EXECUTE format('CREATE TABLE public.%I(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid NOT NULL, payload text)',rel);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',rel);
    EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated,service_role',rel);
    EXECUTE format('CREATE POLICY fixture_tenant ON public.%I FOR ALL TO authenticated USING (escola_id=public.current_tenant_escola_id()) WITH CHECK (escola_id=public.current_tenant_escola_id())',rel);
    EXECUTE format('INSERT INTO public.%I(id,escola_id,payload) VALUES (''20000000-0000-4000-8000-000000000001'',''00000000-0000-4000-8000-000000000001'',''preserve''),(''20000000-0000-4000-8000-000000000002'',''00000000-0000-4000-8000-000000000002'',''foreign'')',rel);
  END LOOP;
END $$;
CREATE TABLE public.pautas_lote_itens(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),job_id uuid NOT NULL REFERENCES public.pautas_lote_jobs(id),payload text);
ALTER TABLE public.pautas_lote_itens ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.pautas_lote_itens TO authenticated,service_role;
CREATE POLICY fixture_parent_tenant ON public.pautas_lote_itens FOR ALL TO authenticated
 USING (EXISTS(SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id=job_id AND j.escola_id=public.current_tenant_escola_id()))
 WITH CHECK (EXISTS(SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id=job_id AND j.escola_id=public.current_tenant_escola_id()));
INSERT INTO public.pautas_lote_itens(id,job_id,payload) VALUES
 ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','preserve'),
 ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','foreign');
INSERT INTO public.profiles(user_id,role,escola_id) VALUES
 ('10000000-0000-4000-8000-000000000001','diretor_pedagogico','00000000-0000-4000-8000-000000000001'),
 ('10000000-0000-4000-8000-000000000002','admin_financeiro','00000000-0000-4000-8000-000000000001'),
 ('10000000-0000-4000-8000-000000000003','professor','00000000-0000-4000-8000-000000000001'),
 ('10000000-0000-4000-8000-000000000004','secretaria','00000000-0000-4000-8000-000000000001'),
 ('10000000-0000-4000-8000-000000000005','diretor_pedagogico','00000000-0000-4000-8000-000000000001'),
 ('10000000-0000-4000-8000-000000000006','admin_financeiro','00000000-0000-4000-8000-000000000001');
INSERT INTO public.escola_users(user_id,escola_id,tenant_type,papel)
 SELECT user_id,escola_id,'k12',role FROM public.profiles;
-- Stale profile alias must not hide the real DP membership.
UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE user_id='10000000-0000-4000-8000-000000000006';
-- Same person, legitimate administrative membership in another school.
INSERT INTO public.escola_users(user_id,escola_id,tenant_type,papel) VALUES
 ('10000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000002','k12','admin_financeiro');
