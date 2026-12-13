-- Synthetic identities, same installed student-authority function body.
CREATE SCHEMA internal;
CREATE TABLE public.alunos(id uuid PRIMARY KEY,profile_id uuid,usuario_auth_id uuid);
CREATE TABLE public.encarregados(id uuid PRIMARY KEY,email text);
CREATE TABLE public.aluno_encarregados(aluno_id uuid,encarregado_id uuid);
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
CREATE OR REPLACE FUNCTION public.portal_user_can_access_aluno(p_aluno_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.alunos a
    WHERE a.id = p_aluno_id
      AND (
        a.profile_id = auth.uid()
        OR a.usuario_auth_id = auth.uid()
      )
  )
  OR EXISTS (
    SELECT 1
    FROM public.aluno_encarregados ae
    JOIN public.encarregados e ON e.id = ae.encarregado_id
    WHERE ae.aluno_id = p_aluno_id
      AND lower(e.email) = lower(auth.jwt() ->> 'email')
  );
$function$;
CREATE FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.curricular',true)='yes' $$;
ALTER TABLE public.planos_aula ADD COLUMN subtema text, ADD COLUMN objetivos text, ADD COLUMN conteudos text, ADD COLUMN anotacoes_alunos_avaliados text;
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,session_id uuid,aluno_id uuid,ativo boolean,status text);
CREATE TABLE public.atividades_pedagogicas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,ano_letivo_id uuid,disciplina_id uuid,plano_aula_id uuid,status text);
INSERT INTO public.alunos VALUES('d0000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000010',NULL);
INSERT INTO public.matriculas VALUES('e0000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001',true,'ativo');
INSERT INTO public.atividades_pedagogicas VALUES('f0000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','publicada');
