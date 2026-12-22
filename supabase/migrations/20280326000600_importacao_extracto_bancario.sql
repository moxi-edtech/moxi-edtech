BEGIN;

-- A rota de importação já usava este bucket, que nunca foi criado.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'conciliacao-extratos', 'conciliacao-extratos', false, 12582912,
  ARRAY['text/csv', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
)
ON CONFLICT (id) DO UPDATE
SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS conciliacao_extratos_select ON storage.objects;
CREATE POLICY conciliacao_extratos_select ON storage.objects
FOR SELECT TO authenticated USING (
  bucket_id = 'conciliacao-extratos'
  AND (storage.foldername(name))[1] = (SELECT public.current_tenant_escola_id())::text
  AND (SELECT public.user_has_role_in_school(
    public.current_tenant_escola_id(),
    ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin']
  ))
);

DROP POLICY IF EXISTS conciliacao_extratos_insert ON storage.objects;
CREATE POLICY conciliacao_extratos_insert ON storage.objects
FOR INSERT TO authenticated WITH CHECK (
  bucket_id = 'conciliacao-extratos'
  AND (storage.foldername(name))[1] = (SELECT public.current_tenant_escola_id())::text
  AND (SELECT public.user_has_role_in_school(
    public.current_tenant_escola_id(),
    ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin']
  ))
);

-- Mesmos papéis que a rota aceita. Faltava a política de UPDATE para fechar o registo.
DROP POLICY IF EXISTS conc_upload_select_financeiro ON public.conciliacao_uploads;
CREATE POLICY conc_upload_select_financeiro ON public.conciliacao_uploads
FOR SELECT TO authenticated USING (
  escola_id = (SELECT public.current_tenant_escola_id())
  AND (SELECT public.user_has_role_in_school(
    public.current_tenant_escola_id(),
    ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin']
  ))
);

DROP POLICY IF EXISTS conc_upload_insert_financeiro ON public.conciliacao_uploads;
CREATE POLICY conc_upload_insert_financeiro ON public.conciliacao_uploads
FOR INSERT TO authenticated WITH CHECK (
  escola_id = (SELECT public.current_tenant_escola_id())
  AND uploaded_by = (SELECT auth.uid())
  AND (SELECT public.user_has_role_in_school(
    public.current_tenant_escola_id(),
    ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin']
  ))
);

DROP POLICY IF EXISTS conc_upload_update_financeiro ON public.conciliacao_uploads;
CREATE POLICY conc_upload_update_financeiro ON public.conciliacao_uploads
FOR UPDATE TO authenticated USING (
  escola_id = (SELECT public.current_tenant_escola_id())
  AND uploaded_by = (SELECT auth.uid())
  AND (SELECT public.user_has_role_in_school(
    public.current_tenant_escola_id(),
    ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin']
  ))
)
WITH CHECK (
  escola_id = (SELECT public.current_tenant_escola_id())
  AND uploaded_by = (SELECT auth.uid())
);

-- Impede que o mesmo movimento entre duas vezes quando os extractos se sobrepõem.
ALTER TABLE public.financeiro_transacoes_importadas ADD COLUMN IF NOT EXISTS chave_movimento text;
CREATE UNIQUE INDEX IF NOT EXISTS financeiro_transacoes_importadas_movimento_key
  ON public.financeiro_transacoes_importadas (escola_id, chave_movimento);

COMMIT;
