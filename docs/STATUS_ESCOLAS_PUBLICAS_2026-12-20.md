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
| `apps/web/tests/unit/school-profile-capabilities.spec.ts` | Existe. Não executado nesta revisão (sem Node). |
| `supabase/ops/tests/regression_public_school_capabilities.sql` | Atualizado: `public`+`tuition` recusado; `budget` pode cobrar emolumentos; sem perfil → sem pagamento. **Não executado** (sem PostgreSQL). |
| Workflow `gracefulness-public-schools.yml` | Aponta para os novos nomes de migração. Sem run para o head atual até hoje. |
| Typecheck do web (`pnpm -C apps/web typecheck`) | Não executado (sem Node). Risco nos ficheiros editados em `main`. |

### Em falta
- Teste de que `authenticated` recebe `permission denied` em `school_finance_model`.
- Teste de `financeiro_lancamentos` com `budget`.
- Teste de portal do aluno com `budget` (sem "Financeiro", sem suspensão).
- Teste de rematrícula com `budget` e `emoluments_only` (balcão sem pedido de serviço).
- Teste ponta a ponta de matrícula, rematrícula, pagamento de emolumento e recibo com
  `public` + `budget` (PUB-008).
- Teste de idempotência dos patches (`rematricula_em_massa`, `prevent_…`).

## 4. Próximos passos

1. Validar as migrações num PostgreSQL com o histórico completo de `main` (CI ou local).
2. Correr o typecheck e os testes unitários do web.
3. Fechar os itens "Em falta" do portal do aluno e do resolver TS.
4. Só depois avaliar PUB-003 a PUB-006.
