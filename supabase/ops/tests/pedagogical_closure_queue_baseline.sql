-- Explicit test-only ACL/session baseline; the production policy is not modified.
GRANT SELECT,INSERT,UPDATE ON public.fechamento_academico_jobs TO authenticated;
GRANT SELECT,INSERT ON public.fechamento_academico_job_steps TO authenticated;
GRANT USAGE,SELECT ON SEQUENCE public.fechamento_academico_job_steps_id_seq TO authenticated;
CREATE POLICY klasse_live_session_guard ON public.fechamento_academico_jobs AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.klasse_auth_session_live())) WITH CHECK ((SELECT public.klasse_auth_session_live()));
CREATE POLICY klasse_live_session_guard ON public.fechamento_academico_job_steps AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.klasse_auth_session_live())) WITH CHECK ((SELECT public.klasse_auth_session_live()));
