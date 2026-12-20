CREATE POLICY import_migrations_uploader_read
ON public.import_migrations
FOR SELECT TO authenticated
USING (
  created_by = (SELECT auth.uid())
  AND coalesce(public.user_has_role_in_school(
    escola_id,
    ARRAY['secretaria', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin']::text[]
  ), false)
);
