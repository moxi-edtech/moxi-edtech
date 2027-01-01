\set ON_ERROR_STOP on
-- Corre depois de behavior_pagamento_parcial.sql: reaproveita as escolas, as propinas e as funções de apoio.
CREATE TABLE public.configuracoes_financeiro(
 escola_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE CASCADE,
 dia_vencimento_padrao integer NOT NULL DEFAULT 10,
 bloquear_inadimplentes boolean NOT NULL DEFAULT false
);
GRANT ALL ON public.configuracoes_financeiro TO authenticated;
INSERT INTO public.configuracoes_financeiro(escola_id) VALUES('20000000-0000-4000-8000-000000000001');
