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
GRANT UPDATE (content) ON public.school_website_theme TO authenticated;
NOTIFY pgrst, 'reload schema';
