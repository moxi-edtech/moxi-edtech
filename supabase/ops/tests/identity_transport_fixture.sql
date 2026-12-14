-- Run ONLY in the disposable Auth/PostgREST/Storage/Realtime CI stack.
-- Deliberately reduced row shape; real authorization candidate is installed
-- separately, unchanged. No production data, no historical replay.
BEGIN;
CREATE TABLE public.aulas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,payload text);
CREATE TABLE public.aula_eventos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,payload text);
CREATE TABLE public.admin_activity_events(id uuid PRIMARY KEY,escola_id uuid NOT NULL,payload text);
CREATE TABLE public.outbox_notificacoes(id uuid PRIMARY KEY,escola_id uuid NOT NULL,payload text);
CREATE TABLE public.atividades_pedagogicas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,turma_id uuid,status text,created_by uuid);
CREATE TABLE public.atividade_entregas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid,atividade_id uuid);
ALTER TABLE public.matriculas ADD COLUMN IF NOT EXISTS aluno_id uuid, ADD COLUMN IF NOT EXISTS turma_id uuid;
GRANT SELECT ON public.alunos TO authenticated;
ALTER TABLE public.alunos ENABLE ROW LEVEL SECURITY;
CREATE POLICY identity_fixture_own_student ON public.alunos FOR SELECT TO authenticated USING(profile_id=auth.uid() AND escola_id=public.current_tenant_escola_id());
DO $fixture$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['aulas','aula_eventos','admin_activity_events','outbox_notificacoes','atividades_pedagogicas','atividade_entregas'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
 EXECUTE format('CREATE POLICY fixture_live ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.klasse_auth_session_live()))',t);
 EXECUTE format('CREATE POLICY fixture_legacy_school ON public.%I FOR SELECT TO authenticated USING (escola_id=public.current_tenant_escola_id())',t);
 END LOOP;
END $fixture$;
-- Storage policy shape mirrors the existing school-folder permission. The
-- synthetic teaching-only bucket tests a bearer URL independently of admissions.
CREATE POLICY identity_fixture_storage_admissions ON storage.objects FOR SELECT TO authenticated
 USING(bucket_id IN ('fichas-inscricao','candidaturas') AND split_part(name,'/',1)=public.current_tenant_escola_id()::text);
-- Reduced academic staff fixture: exact production policies are separately homologated.
CREATE POLICY identity_fixture_storage_academic_staff ON storage.objects FOR SELECT TO authenticated
 USING(bucket_id IN ('pautas_oficiais_fechadas','pautas_zip') AND split_part(name,'/',1)=public.current_tenant_escola_id()::text
 AND public.user_has_role_in_school(public.current_tenant_escola_id(),ARRAY['secretaria','admin_financeiro']));
CREATE POLICY identity_fixture_storage_teacher ON storage.objects FOR SELECT TO authenticated
 USING(bucket_id='identity-test-private' AND split_part(name,'/',1)=public.current_tenant_escola_id()::text
 AND public.user_has_role_in_school(public.current_tenant_escola_id(),ARRAY['professor']));
ALTER PUBLICATION supabase_realtime ADD TABLE public.aulas,public.admin_activity_events;
NOTIFY pgrst,'reload schema';
COMMIT;
