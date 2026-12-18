-- Disposable document queue fixture, not an installed production clone.
CREATE TABLE public.servico_pedidos(
 id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid NOT NULL,matricula_id uuid,
 servico_escola_id uuid,servico_codigo text NOT NULL,servico_nome text,status text NOT NULL,
 valor_cobrado numeric NOT NULL,contexto jsonb,created_by uuid,reason_code text,reason_detail text
);
ALTER TABLE public.servico_pedidos ENABLE ROW LEVEL SECURITY;
CREATE POLICY document_fixture_scope ON public.servico_pedidos TO authenticated
 USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id());
GRANT SELECT,INSERT,UPDATE,DELETE ON public.servico_pedidos TO authenticated;
-- Only existence is used by the candidate preflight; actual list projection is
-- exercised separately by the established free-document queue regression.
CREATE FUNCTION public.documentos_aprovacoes_pagina(uuid,integer,text) RETURNS jsonb
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'FIXTURE_QUEUE_READ_NOT_IMPLEMENTED'; END $$;

CREATE TABLE public.test_document_decisions(escola_id uuid,actor_id uuid,action text,entity_id text,details jsonb);
-- Test seam for the existing audit writer: capture actor and inject failure.
CREATE OR REPLACE FUNCTION public.create_audit_event(uuid,text,text,text,jsonb,jsonb,text,jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF current_setting('fixture.fail_audit',true)='yes' THEN RAISE EXCEPTION 'FIXTURE_AUDIT_FAILURE'; END IF;
 INSERT INTO public.test_document_decisions VALUES($1,auth.uid(),$2,$4,$8);
END $$;
