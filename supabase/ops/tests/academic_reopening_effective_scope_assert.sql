-- Reuse synthetic grade fixture; no historical migrations.
ALTER TABLE public.turma_disciplinas ADD COLUMN avaliacao_disciplina_id uuid;
CREATE TABLE public.excecoes_pauta(escola_id uuid,turma_id uuid,ano_letivo_id uuid,user_id uuid,trimestre integer,disciplina_id uuid,disciplina_catalogo_id uuid,status text,expira_em timestamptz);
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT public.safe_auth_uid()$$;
CREATE OR REPLACE FUNCTION public.klasse_identity_legacy_role_allowed(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('fixture.teacher',true)='yes'$$;
INSERT INTO public.professores VALUES(fid(14),fid(1),fid(10));
UPDATE public.turma_disciplinas SET avaliacao_disciplina_id=fid(15),professor_id=fid(14);
INSERT INTO public.avaliacoes(id,escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso) VALUES(fid(16),fid(1),fid(6),fid(21),2026,1,'MAC','MAC',1);
INSERT INTO public.excecoes_pauta VALUES(fid(1),fid(3),fid(2),fid(10),1,fid(15),fid(5),'APROVADO',now()+interval '1 hour');
-- The exact production predecessor is installed in the isolated fixture.
CREATE FUNCTION public.can_bypass_pauta_lock(p_escola_id uuid, p_turma_id uuid, p_avaliacao_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 SELECT p_user_id=auth.uid() AND EXISTS(
   SELECT 1 FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id
   JOIN public.excecoes_pauta e ON e.escola_id=p_escola_id AND e.turma_id=td.turma_id
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=p_escola_id
   JOIN public.anos_letivos y ON y.id=e.ano_letivo_id AND y.escola_id=p_escola_id AND y.ano=t.ano_letivo
   WHERE a.id=p_avaliacao_id AND a.escola_id=p_escola_id AND td.escola_id=p_escola_id
     AND td.turma_id=p_turma_id AND e.user_id=p_user_id AND e.status='APROVADO' AND e.expira_em>now()
     AND (e.trimestre IS NULL OR e.trimestre=a.trimestre)
     AND (e.disciplina_id IS NULL OR e.disciplina_id=td.avaliacao_disciplina_id));
$function$;
REVOKE ALL ON FUNCTION public.can_bypass_pauta_lock(uuid,uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_bypass_pauta_lock(uuid,uuid,uuid,uuid) TO authenticated;
\ir ../candidates/academic_reopening_effective_scope_v1.sql
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',fid(10),'escola_id',fid(1))::text,true),set_config('fixture.live','yes',true),set_config('fixture.teacher','yes',true);
DO $test$
BEGIN
 IF public.can_bypass_pauta_lock(fid(1),fid(3),fid(16),fid(10)) IS DISTINCT FROM true THEN RAISE EXCEPTION 'valid approval does not unlock'; END IF;
 IF public.can_bypass_pauta_lock(fid(1),fid(3),fid(16),fid(9)) IS DISTINCT FROM false THEN RAISE EXCEPTION 'wrong actor'; END IF;
 IF public.can_bypass_pauta_lock(fid(100),fid(3),fid(16),fid(10)) IS DISTINCT FROM false THEN RAISE EXCEPTION 'wrong tenant'; END IF;
 UPDATE public.excecoes_pauta SET disciplina_catalogo_id=NULL;
 IF public.can_bypass_pauta_lock(fid(1),fid(3),fid(16),fid(10)) IS DISTINCT FROM false THEN RAISE EXCEPTION 'null wildcard'; END IF;
 UPDATE public.excecoes_pauta SET disciplina_catalogo_id=fid(5),trimestre=2;
 IF public.can_bypass_pauta_lock(fid(1),fid(3),fid(16),fid(10)) IS DISTINCT FROM false THEN RAISE EXCEPTION 'wrong term'; END IF;
 UPDATE public.excecoes_pauta SET trimestre=1,expira_em=now()-interval '1 second';
 IF public.can_bypass_pauta_lock(fid(1),fid(3),fid(16),fid(10)) IS DISTINCT FROM false THEN RAISE EXCEPTION 'expired approval'; END IF;
 UPDATE public.excecoes_pauta SET expira_em=now()+interval '1 hour',status='EXPIRADO';
 IF public.can_bypass_pauta_lock(fid(1),fid(3),fid(16),fid(10)) IS DISTINCT FROM false THEN RAISE EXCEPTION 'revoked approval'; END IF;
 UPDATE public.excecoes_pauta SET status='APROVADO';
 UPDATE public.turma_disciplinas SET professor_id=NULL;
 IF public.can_bypass_pauta_lock(fid(1),fid(3),fid(16),fid(10)) IS DISTINCT FROM false THEN RAISE EXCEPTION 'removed assignment'; END IF;
 UPDATE public.turma_disciplinas SET professor_id=fid(14);
 PERFORM set_config('fixture.live','no',true);
 IF public.can_bypass_pauta_lock(fid(1),fid(3),fid(16),fid(10)) IS DISTINCT FROM false THEN RAISE EXCEPTION 'revoked session'; END IF;
 PERFORM set_config('fixture.live','yes',true);
 PERFORM set_config('fixture.teacher','no',true);
 IF public.can_bypass_pauta_lock(fid(1),fid(3),fid(16),fid(10)) IS DISTINCT FROM false THEN RAISE EXCEPTION 'revoked teaching grant'; END IF;
 IF has_function_privilege('anon','public.can_bypass_pauta_lock(uuid,uuid,uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'anon execute'; END IF;
END $test$;
ROLLBACK;
SELECT 'REOPENING_SCOPE_FIXTURE_PASSED';
