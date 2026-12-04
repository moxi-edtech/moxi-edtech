\set ON_ERROR_STOP on
-- Disposable projection of the production storage API's SELECT scope.
CREATE SCHEMA storage;
CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,bucket_id text NOT NULL,name text NOT NULL);
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array(name,'/'))[1:cardinality(string_to_array(name,'/'))-1] $$;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO authenticated;
GRANT SELECT ON storage.objects TO authenticated;
CREATE POLICY "Escolas podem ver seus comprovativos" ON storage.objects FOR SELECT TO authenticated
USING(bucket_id='billing-proofs' AND (storage.foldername(name))[1]=public.current_tenant_escola_id()::text);
-- Two pupils in the same school and a distinct school.
INSERT INTO alunos(id,escola_id,nome,profile_id) VALUES
 ('00000000-0000-4000-8000-000000000a77','00000000-0000-4000-8000-000000000a11','Synthetic other','00000000-0000-4000-8000-000000000a78');
INSERT INTO escola_users(escola_id,user_id,papel) VALUES
 ('00000000-0000-4000-8000-000000000a11','00000000-0000-4000-8000-000000000a78','aluno'),
 ('00000000-0000-4000-8000-000000000a11','00000000-0000-4000-8000-000000000a79','encarregado');
-- Same verified guardian relationship logic as the installed function.
CREATE OR REPLACE FUNCTION public.portal_user_can_access_aluno(p_aluno_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.alunos a WHERE a.id=p_aluno_id AND (a.profile_id=auth.uid() OR a.usuario_auth_id=auth.uid()))
 OR EXISTS(SELECT 1 FROM public.aluno_encarregados ae JOIN public.encarregados e ON e.id=ae.encarregado_id WHERE ae.aluno_id=p_aluno_id AND lower(e.email)=lower(auth.jwt()->>'email'))
$$;
INSERT INTO encarregados VALUES ('00000000-0000-4000-8000-000000000a80','guardian@fixture.invalid');
INSERT INTO aluno_encarregados VALUES ('00000000-0000-4000-8000-000000000a12','00000000-0000-4000-8000-000000000a80');
INSERT INTO storage.objects(bucket_id,name) VALUES
 ('billing-proofs','00000000-0000-4000-8000-000000000a11/00000000-0000-4000-8000-000000000a12/own.pdf'),
 ('billing-proofs','00000000-0000-4000-8000-000000000a11/00000000-0000-4000-8000-000000000a77/other.pdf'),
 ('billing-proofs','00000000-0000-4000-8000-000000000b11/00000000-0000-4000-8000-000000000b12/foreign.pdf'),
 ('billing-proofs','00000000-0000-4000-8000-000000000a11/legacy/old.pdf');
-- Add proof timestamps after the original validator tests; no new settlement.
UPDATE pagamentos SET meta=meta||jsonb_build_object('submitted_at','2026-12-03T22:51:00Z') WHERE id IN ('00000000-0000-4000-8000-000000000a18','00000000-0000-4000-8000-000000000a19');
