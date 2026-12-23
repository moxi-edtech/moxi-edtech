-- Extend the isolated batch SSOT fixture. No live data, no auth secrets.
CREATE TABLE public.escolas(id uuid PRIMARY KEY,nome text NOT NULL);
INSERT INTO public.escolas VALUES
('00000000-0000-0000-0000-000000000001','QA Alfa'),
('00000000-0000-0000-0000-000000000101','QA Beta');
ALTER TABLE public.documentos_emitidos ADD COLUMN revoked_by uuid;
ALTER TABLE public.pagamentos ADD COLUMN settled_at timestamptz;
ALTER INDEX public.documentos_emitidos_mensalidade_id_idx RENAME TO uq_documentos_recibo_por_mensalidade;
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql AS $$ SELECT auth.uid() $$;
CREATE TABLE public.financeiro_pagamento_alocacoes(escola_id uuid,pagamento_id uuid,mensalidade_id uuid,natureza text);
CREATE TABLE public.audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb,before jsonb,after jsonb);
INSERT INTO public.mensalidades(id,escola_id,aluno_id,status,valor_pago_total,ano_letivo,ano_referencia,mes_referencia)
VALUES ('00000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','pago',3000,2026,2026,12),
('00000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','pago',3000,2027,2027,1);
INSERT INTO public.pagamentos(id,escola_id,aluno_id,mensalidade_id,status,valor_pago,meta)
VALUES ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000006','settled',3000,'{}'),
('00000000-0000-0000-0000-000000000023','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000007','settled',3000,'{}');
