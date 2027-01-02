-- Synthetic model for the nine-file Finance/SWR delivery. Not a migration.
-- The runner accepts only its local, disposable Supabase instance.
BEGIN;
DO $fixture$
BEGIN
  IF current_setting('server_version_num')::int / 10000 <> 17
     OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace
                  WHERE s.nspname='public' AND c.relname IN ('escolas','alunos','matriculas','mensalidades','profiles','escola_users','anos_letivos','turmas'))
  THEN RAISE EXCEPTION 'fresh PG17 fixture required'; END IF;
END $fixture$;

CREATE TABLE public.escolas (id uuid PRIMARY KEY, slug text NOT NULL);
CREATE TABLE public.escola_users (escola_id uuid REFERENCES public.escolas, user_id uuid REFERENCES auth.users, PRIMARY KEY(escola_id,user_id));
CREATE TABLE public.profiles (user_id uuid PRIMARY KEY REFERENCES auth.users, escola_id uuid, current_escola_id uuid, created_at timestamptz DEFAULT now());
CREATE TABLE public.anos_letivos (id uuid PRIMARY KEY, escola_id uuid REFERENCES public.escolas, ano int NOT NULL, data_inicio date, data_fim date, ativo bool NOT NULL);
CREATE TABLE public.turmas (id uuid PRIMARY KEY, escola_id uuid REFERENCES public.escolas, nome text NOT NULL);
CREATE TABLE public.alunos (id uuid PRIMARY KEY, escola_id uuid REFERENCES public.escolas, nome text NOT NULL, bi_numero text, telefone_responsavel text);
CREATE TABLE public.matriculas (id uuid PRIMARY KEY, escola_id uuid REFERENCES public.escolas, aluno_id uuid REFERENCES public.alunos NOT NULL,
  turma_id uuid REFERENCES public.turmas, session_id uuid REFERENCES public.anos_letivos, ano_letivo int, status text NOT NULL);
CREATE TABLE public.mensalidades (id uuid PRIMARY KEY, escola_id uuid REFERENCES public.escolas, aluno_id uuid REFERENCES public.alunos,
  matricula_id uuid REFERENCES public.matriculas, ano_letivo text, valor numeric, status text, data_vencimento date);
CREATE INDEX ON public.matriculas(aluno_id);
CREATE INDEX ON public.mensalidades(matricula_id);

ALTER TABLE public.escola_users ENABLE ROW LEVEL SECURITY;
CREATE POLICY self_membership ON public.escola_users FOR SELECT TO authenticated USING (user_id=(SELECT auth.uid()));
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY self_profile ON public.profiles FOR SELECT TO authenticated USING (user_id=(SELECT auth.uid()));
CREATE FUNCTION public.has_access_to_escola_fast(p_escola_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS
$$ SELECT EXISTS (SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_escola_id AND e.user_id=(SELECT auth.uid())) $$;
CREATE FUNCTION public.get_my_escola_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS
$$ SELECT escola_id FROM public.escola_users WHERE user_id=(SELECT auth.uid()) ORDER BY escola_id LIMIT 1 $$;
REVOKE ALL ON FUNCTION public.has_access_to_escola_fast(uuid),public.get_my_escola_id() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.has_access_to_escola_fast(uuid),public.get_my_escola_id() TO authenticated;
ALTER TABLE public.escolas ENABLE ROW LEVEL SECURITY;
CREATE POLICY member_school ON public.escolas FOR SELECT TO authenticated USING (public.has_access_to_escola_fast(id));
DO $rls$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['anos_letivos','turmas','alunos','matriculas','mensalidades'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('CREATE POLICY own_school ON public.%I FOR SELECT TO authenticated USING (public.has_access_to_escola_fast(escola_id))',tbl);
 END LOOP;
END $rls$;
REVOKE ALL ON public.escolas,public.escola_users,public.profiles,public.anos_letivos,public.turmas,
 public.alunos,public.matriculas,public.mensalidades FROM anon,authenticated;
GRANT SELECT ON public.escolas,public.escola_users,public.profiles,public.anos_letivos,public.turmas,
 public.alunos,public.matriculas,public.mensalidades TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.escola_users TO service_role;

INSERT INTO public.escolas VALUES
 ('80300000-0000-4000-8000-000000000001','hml-803-a'),
 ('80300000-0000-4000-8000-000000000002','hml-803-b');
INSERT INTO public.anos_letivos VALUES
 ('80300000-0000-4000-8000-000000000011','80300000-0000-4000-8000-000000000001',2026,'2026-09-01','2027-08-31',true),
 ('80300000-0000-4000-8000-000000000012','80300000-0000-4000-8000-000000000001',2026,'2026-09-01','2027-08-31',false),
 ('80300000-0000-4000-8000-000000000013','80300000-0000-4000-8000-000000000002',2026,'2026-09-01','2027-08-31',true);
INSERT INTO public.turmas VALUES
 ('80300000-0000-4000-8000-000000000021','80300000-0000-4000-8000-000000000001','Turma A'),
 ('80300000-0000-4000-8000-000000000022','80300000-0000-4000-8000-000000000001','Fora do ano'),
 ('80300000-0000-4000-8000-000000000023','80300000-0000-4000-8000-000000000002','Turma B');
INSERT INTO public.alunos
SELECT ('80300000-0001-4000-8000-'||lpad(n::text,12,'0'))::uuid,'80300000-0000-4000-8000-000000000001',
 CASE WHEN n<=2 THEN 'Álvaro' ELSE 'Aluno fictício '||lpad(n::text,4,'0') END,NULL,NULL
 FROM generate_series(1,1450) n;
INSERT INTO public.alunos VALUES
 ('80300000-0001-4000-8000-000000009001','80300000-0000-4000-8000-000000000002','Aluno fictício B',NULL,NULL);
INSERT INTO public.matriculas
SELECT ('80300000-0002-4000-8000-'||lpad(n::text,12,'0'))::uuid,'80300000-0000-4000-8000-000000000001',
 ('80300000-0001-4000-8000-'||lpad(n::text,12,'0'))::uuid,'80300000-0000-4000-8000-000000000021',
 CASE WHEN n=3 THEN NULL ELSE '80300000-0000-4000-8000-000000000011'::uuid END,2026,'ativa'
 FROM generate_series(1,1450) n;
-- Same numerical year, non-matching session: must not displace any current matrícula.
INSERT INTO public.matriculas VALUES
 ('80300000-0002-4000-8000-000000000000','80300000-0000-4000-8000-000000000001','80300000-0001-4000-8000-000000000001','80300000-0000-4000-8000-000000000022','80300000-0000-4000-8000-000000000012',2026,'ativa'),
 ('80300000-0002-4000-8000-000000009001','80300000-0000-4000-8000-000000000002','80300000-0001-4000-8000-000000009001','80300000-0000-4000-8000-000000000023','80300000-0000-4000-8000-000000000013',2026,'ativa');
INSERT INTO public.mensalidades
SELECT gen_random_uuid(),e.escola_id,e.aluno_id,e.id,'2026',10,CASE WHEN n=0 THEN 'pago' ELSE 'pendente' END,DATE '2000-01-01'
FROM public.matriculas e CROSS JOIN generate_series(0,17) n
WHERE e.turma_id='80300000-0000-4000-8000-000000000021';
NOTIFY pgrst, 'reload schema';
COMMIT;
