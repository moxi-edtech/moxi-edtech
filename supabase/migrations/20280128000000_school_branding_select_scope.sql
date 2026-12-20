-- Public logo URLs remain public. Object metadata listing is tenant-scoped.
-- Storage upsert requires SELECT in addition to existing INSERT and UPDATE.
-- Restore only the scoped permission, not the historical bucket-wide SELECT.
DROP POLICY IF EXISTS school_branding_select ON storage.objects;
CREATE POLICY school_branding_select
ON storage.objects
AS PERMISSIVE
FOR SELECT
TO authenticated
USING (
  CASE
    WHEN bucket_id = 'school-branding'
      AND split_part(name, '/', 1) = 'escolas'
      AND split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND split_part(name, '/', 3) = 'logo'
      AND split_part(name, '/', 4) <> ''
      AND array_length(string_to_array(name, '/'), 1) = 4
    THEN public.user_has_role_in_school(
      split_part(name, '/', 2)::uuid,
      ARRAY['admin', 'admin_escola', 'secretaria']::text[]
    )
    ELSE false
  END
);
-- Existing restrictive klasse_live_session_guard and write policies remain intact.
