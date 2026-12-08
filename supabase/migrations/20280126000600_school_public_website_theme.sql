-- Website palette is independent of internal branding and admissions configuration.
CREATE TABLE public.school_website_theme (
  escola_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE CASCADE,
  primary_color text NOT NULL CHECK (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  accent_color text NOT NULL CHECK (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  footer_color text NOT NULL CHECK (footer_color ~ '^#[0-9A-Fa-f]{6}$'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
);

ALTER TABLE public.school_website_theme ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.school_website_theme FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.school_website_theme TO authenticated;
GRANT UPDATE (primary_color, accent_color, footer_color, revision) ON public.school_website_theme TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.school_website_theme TO service_role;

CREATE POLICY school_website_theme_manage ON public.school_website_theme
FOR ALL TO authenticated
USING (public.user_has_role_in_school(escola_id, ARRAY['admin_escola','admin','staff_admin','admin_financeiro']::text[]))
WITH CHECK (public.user_has_role_in_school(escola_id, ARRAY['admin_escola','admin','staff_admin','admin_financeiro']::text[]));

CREATE POLICY klasse_live_session_guard ON public.school_website_theme
AS RESTRICTIVE FOR ALL TO authenticated
USING ((SELECT public.klasse_auth_session_live()))
WITH CHECK ((SELECT public.klasse_auth_session_live()));

-- Only seed the known pilot; never overwrite an edited palette.
INSERT INTO public.school_website_theme (escola_id, primary_color, accent_color, footer_color)
SELECT id, '#215F9A', '#C00000', '#0B1E31' FROM public.escolas
WHERE slug = 'colegio-zinga'
ON CONFLICT (escola_id) DO NOTHING;

NOTIFY pgrst, 'reload schema';
