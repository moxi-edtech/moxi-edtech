# KLASSE — Escolas públicas: status e backlog (2026-12-20)

Atualiza `docs/STATUS_ESCOLAS_PUBLICAS_2026-10-01.md` após a reconciliação do branch
`feat/public-schools-readiness-sprint` com `main` (merge `5ae3bf337`).

**Estado global: não pronto para piloto.** Código parcialmente corrigido, não validado
contra PostgreSQL nem por typecheck nesta revisão.

---

## 1. Decisões de produto registadas

| ID | Decisão | Estado |
|---|---|---|
| PUB-001 | Escola `public` nunca opera propina recorrente (`public` + `tuition` recusado por CHECK na tabela). | Implementado no branch. |
| EMOL | Emolumentos são cobrados em escolas públicas em qualquer modelo, incluindo `budget`. | Implementado no branch (`emolument` permitido para qualquer perfil ativo). |
| FAIL-CLOSED | Escola sem perfil ativo não tem modelo financeiro; nenhuma operação financeira transacional é permitida. | Implementado no branch (sem fallback para `tuition`). |

## 2. Código

### Feito no branch
- Guardas de perfil em triggers de `mensalidades` e `pagamentos`.
- `school_finance_model` / `school_finance_allows_operation` / `assert_school_finance_operation`.
- `school_finance_model` e `school_finance_allows_operation` removidos de `authenticated`
  (leitura entre tenants fechada). Sem chamadas RPC na aplicação.
- Patch de `rematricula_em_massa` com marcador único e idempotente.
- Patch de `prevent_rematricula_grant_with_origin_debt` sobre a definição atual de `main`
  (preserva REM-GR-001/002: só dívida vencida bloqueia).
- Portal do aluno: layout (suspensão só com `recurringTuition`), navegação
  (sem "Financeiro" em `budget`), alertas de propina, API `financeiro` (`budget` → `available: false`).
- Migrações renomeadas para `20280401000000_*` e `20280401000100_*`, depois da última
  migração de `main` (`20280325000001`). Os nomes antigos colidiam com migrações de `main`.

- Resolver TS fail-closed: sem perfil ativo, `resolveSchoolOperatingProfile` devolve
  `MISSING_PROFILE` (`missing: true`) e todas as capacidades financeiras ficam desligadas.
  O fallback privado/`tuition` foi removido, igual à base de dados.
- Capacidades TS alinhadas com a base de dados: emolumentos em qualquer perfil ativo
  (incluindo `budget`); pagamentos ad hoc não existem em `budget`; portal do aluno mostra
  serviços em qualquer modelo, mensalidades só em `tuition`.
- `api/aluno/financeiro/comprovativo` recusa (409) quando não há propina recorrente.
- `api/aluno/financeiro`: o ledger exclui `origem = mensalidade` quando não há propina.

### Em falta
- **Componentes e rotas de rematrícula/balcão** ficaram na versão de `main`. As escritas
  continuam protegidas pelas migrações, mas a UI não reflete o perfil:
  `TabFinanceiro`, `RematriculaBanner`, `BalcaoAtendimento`, `RematriculaBalcaoModal`,
  `useRematriculaBalcao`, `api/secretaria/balcao/rematriculas/*`, `api/secretaria/rematricula/*`,
  `api/aluno/rematricula/status`.
  **Atualização:** os cinco gates de dívida do servidor passam por `resolveRematriculaDebtGate` (só com `financialSuspension`). Os componentes de UI leem o estado do servidor, por isso herdam a regra; não foram alterados.
- **PUB-002 (escritores):** `financeiro_lancamentos` (balcão, origem `servico_balcao`) não tem
  guarda; confirmar que emolumentos não criam mensalidades nesse caminho. Rotas da lista do
  documento de 1 de outubro ainda por verificar uma a uma.
- **Padronizar pagamento sem mensalidade:** um pagamento de emolumento gravado em `pagamentos`
  sem `mensalidade_id` cai em `student_payment` e é recusado em `budget`. Confirmar se algum
  caminho faz isso.
- **PUB-003 Orçamento:** só existe a capacidade `budgetModule`. Falta fluxo (dotações,
  execução, autorizações, relatórios, auditoria).
- **PUB-004 Emolumentos E2E:** catálogo, recibo, isenção, permissões, ligação a fiscal.
- **PUB-005 Académico/regulatório:** bloqueado. Falta fonte normativa aprovada, versionamento e
  testes de casos-limite. `canUseAutomaticLegalAssessment()` continua `false`.
- **PUB-006 Documentos oficiais:** só existe o scaffold (`documentProfile`).
- **PUB-007 Navegação:** portal do professor e painel admin por capacidade (a verificar).

### Riscos de integração
- Migrações de `main` posteriores podem redefinir funções tocadas. Os patches por
  `pg_get_functiondef` falham de forma fechada se a âncora mudar; ainda assim é preciso
  validar a ordem no banco.
- Backfill obrigatório: escolas privadas sem perfil ativo deixam de poder cobrar propina
  (query no PR).

## 3. Testes

| Teste | Estado |
|---|---|
| `apps/web/tests/unit/school-profile-capabilities.spec.ts` | **Passa** localmente (5/5, `node --import tsx --test`). |
| `supabase/ops/tests/regression_public_school_capabilities.sql` | **Passa** localmente em PostgreSQL 17.12, numa base limpa, após bootstrap → guards → rematrícula (ficheiros LF). |
| Workflow `gracefulness-public-schools.yml` | **Verde** no commit `27620e734` (run 50636521659). |
| Typecheck do web (`pnpm run typecheck` em `apps/web`) | Só falha `AdmissionForm.tsx` (`uuid` não declarado). Erro **já existe em `main`**, não é deste branch. |
| CI do PR #805 (`27620e734`) | 34 passam, 1 falha (`full-schema`, replay — fora de âmbito), restantes pendentes à data desta nota. |

### Em falta
- Teste de que `authenticated` recebe `permission denied` em `school_finance_model`.
- Teste de `financeiro_lancamentos` com `budget`.
- Teste de portal do aluno com `budget` (sem "Financeiro", sem suspensão).
- Teste de rematrícula com `budget` e `emoluments_only` (balcão sem pedido de serviço).
- Teste ponta a ponta de matrícula, rematrícula, pagamento de emolumento e recibo com
  `public` + `budget` (PUB-008).
- Teste de idempotência dos patches (`rematricula_em_massa`, `prevent_…`).

## 4. Próximos passos

1. Fechar os checks pendentes do PR #805 e tratar as falhas que aparecerem.
2. Declarar `uuid` em `apps/web` (ou remover o import em `AdmissionForm.tsx`), em `main` e neste branch. Fora de âmbito do PR; decidir separadamente.
3. Balcão de rematrícula: **decidido** exigir sempre pedido `SERV_REMATRICULA`, mesmo com emolumento R$0. `main` já se comporta assim; não há patch. Escolas sem propina continuam a pagar o emolumento pelo pedido.
4. Replay `full-schema` (`42P13`): causado por `20261128020002_fix_tenant_profiles_by_ids_role_cast.sql`, que existe em `main`. Não é deste branch. Fora de âmbito por decisão do utilizador.
5. Fechar os itens "Em falta" do portal do aluno, UI de rematrícula/balcão e resolver TS.
6. Só depois avaliar PUB-003 a PUB-006.
