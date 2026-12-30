BEGIN;

-- financeiro_ledger: leitura por papel.
--
-- A política instalada deixava qualquer membro da escola, incluindo professores e
-- alunos, ler todos os movimentos financeiros pela Data API. Segue-se o critério já
-- usado em mensalidades:
--   - papel financeiro ou de direcção na escola do movimento: todos os movimentos;
--   - aluno ou encarregado: só os movimentos dos alunos a que está ligado;
--   - super admin: sem alteração.
--
-- As políticas restritivas (sessão activa e domínio pedagógico) não mudam. Escritas
-- continuam reservadas ao trigger, através de fn_ledger_insert_once.
--
-- Os conjuntos de escolas são subconsultas não correlacionadas: avaliados uma vez por
-- consulta, e não por linha.
--
-- O histórico cria "Acesso Ledger por Escola"; os ambientes instalados têm
-- financeiro_ledger_select. Removem-se os dois nomes para não sobrar uma política
-- permissiva antiga.
--
-- A política antiga também era a única que deixava o trigger inserir numa base criada
-- pelo histórico, onde a função corre com os direitos do chamador. Fixa-se o modo já
-- instalado em produção e homologação. O search_path vem de 20270718134000.
ALTER FUNCTION public.fn_sync_financeiro_ledger() SECURITY DEFINER;

DROP POLICY IF EXISTS "Acesso Ledger por Escola" ON public.financeiro_ledger;
DROP POLICY IF EXISTS financeiro_ledger_select ON public.financeiro_ledger;
CREATE POLICY financeiro_ledger_select ON public.financeiro_ledger
FOR SELECT TO authenticated
USING (
  (SELECT public.is_super_admin())
  OR escola_id IN (
    SELECT eu.escola_id
    FROM public.escola_users eu
    WHERE eu.user_id = (SELECT auth.uid())
      AND public.user_has_role_in_school(
        eu.escola_id,
        ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin', 'diretor']
      )
  )
  OR (
    (
      escola_id = (SELECT public.current_tenant_escola_id())
      OR escola_id IN (
        SELECT eu.escola_id
        FROM public.escola_users eu
        WHERE eu.user_id = (SELECT auth.uid())
      )
    )
    AND public.portal_user_can_access_aluno(aluno_id)
  )
);

COMMIT;
