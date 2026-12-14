ALTER TABLE public.matriculas ADD COLUMN numero_chamada integer, ADD COLUMN ano_letivo integer DEFAULT 2026;
ALTER TABLE public.turma_disciplinas ADD COLUMN avaliacao_disciplina_id uuid;
UPDATE public.turma_disciplinas td SET avaliacao_disciplina_id=cm.disciplina_id FROM public.curso_matriz cm WHERE cm.id=td.curso_matriz_id;
ALTER TABLE public.avaliacoes ADD COLUMN nome text,ADD COLUMN nota_max numeric,ADD COLUMN ano_letivo integer;
UPDATE public.avaliacoes SET nome=tipo,nota_max=20,ano_letivo=2026;
UPDATE public.professores SET profile_id=fid(77) WHERE id=fid(9);
INSERT INTO public.escola_users VALUES(fid(1),fid(77),'professor');
CREATE TABLE public.excecoes_pauta(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,disciplina_id uuid,disciplina_catalogo_id uuid,ano_letivo_id uuid,trimestre int,user_id uuid,solicitado_por uuid,motivo text,status text,expira_em timestamptz,created_at timestamptz DEFAULT now());
ALTER TABLE public.excecoes_pauta ENABLE ROW LEVEL SECURITY;
CREATE POLICY request_scope ON public.excecoes_pauta FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id() AND current_setting('test.polo',true)='yes');
GRANT SELECT ON public.excecoes_pauta TO authenticated;
CREATE OR REPLACE FUNCTION public.klasse_institutional_membership_authority(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('user_id',auth.uid(),'school_id',$1,'membership_role',current_setting('test.role',true),'capabilities',CASE WHEN current_setting('test.cap',true)='yes' THEN '["grades.read","grades.reopen"]'::jsonb ELSE '[]'::jsonb END) $$;
INSERT INTO public.excecoes_pauta VALUES(fid(81),fid(1),fid(4),fid(8),fid(8),fid(2),1,fid(77),fid(77),'Corrigir registos','PENDENTE',now()+interval '2 hours'),(fid(82),fid(91),fid(94),fid(98),fid(98),fid(92),1,fid(99),fid(99),'Outra escola','PENDENTE',now()+interval '2 hours');
-- Former student with recorded evidence must remain visible; excluded elective without marks must not.
UPDATE public.matriculas SET ativo=false WHERE id=fid(21201);
DELETE FROM public.notas WHERE matricula_id=fid(21203);
