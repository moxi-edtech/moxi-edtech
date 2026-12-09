-- Extend the existing website settings row; no new public data plane or role.
ALTER TABLE public.school_website_theme
ADD COLUMN content jsonb NOT NULL DEFAULT '{"about":"","mission":"","values":"","gallery":[],"news":[]}'::jsonb,
ADD CONSTRAINT school_website_content_shape CHECK (
  jsonb_typeof(content) = 'object'
  AND content ?& ARRAY['about','mission','values','gallery','news']
  AND jsonb_typeof(content->'about') = 'string'
  AND length(content->>'about') <= 4000
  AND jsonb_typeof(content->'mission') = 'string'
  AND length(content->>'mission') <= 1000
  AND jsonb_typeof(content->'values') = 'string'
  AND length(content->>'values') <= 1000
  AND CASE WHEN jsonb_typeof(content->'gallery') = 'array' THEN jsonb_array_length(content->'gallery') <= 12 ELSE false END
  AND CASE WHEN jsonb_typeof(content->'news') = 'array' THEN jsonb_array_length(content->'news') <= 8 ELSE false END
  AND octet_length(content::text) <= 40000
);
-- The API reads content after INSERT/UPDATE and supports first publication.
GRANT SELECT (content), INSERT (content), UPDATE (content)
  ON public.school_website_theme TO authenticated;

-- Existing production bucket; also provision it for incremental test environments.
-- Never change an existing bucket's visibility or limits.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('school-branding', 'school-branding', true, 2097152,
  ARRAY['image/png','image/jpeg','image/webp','image/svg+xml']::text[])
ON CONFLICT (id) DO NOTHING;

-- Website uploads have their own path and must use the same role contract
-- as the editorial API. Keep existing logo permissions unchanged.
CREATE POLICY school_website_gallery_guard ON storage.objects
AS RESTRICTIVE FOR ALL TO authenticated
USING (
  CASE WHEN bucket_id = 'school-branding' AND split_part(name, '/', 3) = 'website'
    THEN CASE WHEN name ~ '^escolas/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/website/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
      THEN public.user_has_role_in_school(split_part(name, '/', 2)::uuid,
        ARRAY['admin_escola','admin','staff_admin','admin_financeiro']::text[])
      ELSE false END
    ELSE true END
)
WITH CHECK (
  CASE WHEN bucket_id = 'school-branding' AND split_part(name, '/', 3) = 'website'
    THEN CASE WHEN name ~ '^escolas/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/website/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
      THEN public.user_has_role_in_school(split_part(name, '/', 2)::uuid,
        ARRAY['admin_escola','admin','staff_admin','admin_financeiro']::text[])
      ELSE false END
    ELSE true END
);
CREATE POLICY school_website_gallery_insert ON storage.objects
FOR INSERT TO authenticated WITH CHECK (
  bucket_id = 'school-branding' AND split_part(name, '/', 3) = 'website'
);
CREATE POLICY school_website_gallery_select ON storage.objects
FOR SELECT TO authenticated USING (
  bucket_id = 'school-branding' AND split_part(name, '/', 3) = 'website'
);
NOTIFY pgrst, 'reload schema';
