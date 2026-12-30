BEGIN;

-- pagamentos: leitura por papel.
--
-- pagamentos_select deixava qualquer membro da escola activa, incluindo professores e
-- alunos, ler todos os pagamentos sem comprovativo pela Data API. Passam a ler:
--   - papéis financeiros, secretaria, administração e director: os da escola activa;
--   - aluno ou encarregado: só os dos alunos a que está ligado.
--
-- A condição da escola activa mantém-se, por isso ninguém ganha acesso. A função de
-- papéis já inclui admin_secretaria (via secretaria) e super admin. As políticas
-- restritivas (comprovativo, sessão e domínio pedagógico) e as de escrita não mudam.
DROP POLICY IF EXISTS pagamentos_select ON public.pagamentos;
CREATE POLICY pagamentos_select ON public.pagamentos
FOR SELECT TO authenticated
USING (
  escola_id = (SELECT public.current_tenant_escola_id())
  AND (
    (SELECT public.user_has_role_in_school(
      public.current_tenant_escola_id(),
      ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin', 'diretor']
    ))
    OR public.portal_user_can_access_aluno(aluno_id)
  )
);

COMMIT;
