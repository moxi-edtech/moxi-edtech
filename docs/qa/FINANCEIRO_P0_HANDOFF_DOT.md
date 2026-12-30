# Handoff — Financeiro P0 (PR #849) para o Dot

**Data:** 2026-12-22 · **Branch:** `fix/financeiro-conciliacao-authz`

O código está escrito. Falta homologar com sessões reais. As migrações desta PR, da #850 e da #854 foram aplicadas em `klasse-homologacao` em 22/12/2026. **Não foram aplicadas em produção.**

Verificado em homologação por SQL, com funções e triggers reais e os 14 perfis QA simulados numa transacção revertida: conciliação válida, recusas (professor, outra escola, débito, valor diferente, repetição), leitura por papel e isolamento entre escolas. Falta concorrência, SMS, recibo, fecho de caixa, encarregado, rotas e ecrãs.

Reabertura após estorno verificada da mesma forma: aluno errado, estorno, aluno certo, novo estorno, terceira conciliação.

**Ecrã, privacidade e importação do extracto:** corrigidos em #861, #862 e #864. As migrações `…000500` e `…000600` estão aplicadas em `klasse-homologacao`, não em produção. A aplicação ainda não está publicada em homologação: só depois disso se pode testar o percurso no ecrã.

Percurso a testar com login real, nas escolas Alfa e Beta:

1. Secretaria importa um extracto CSV com `25.000,00` e `10/12/2026`. Confirmar valor e data na lista.
2. Importar o mesmo ficheiro outra vez: "Sem movimentos novos."
3. Conciliar com um aluno: propina paga e linha conciliada.
4. Estornar o pagamento: a linha volta a pendente e pode ser conciliada com outro aluno.
5. Professor, aluno e Director Pedagógico não abrem o extracto. O Director lê, mas não importa nem concilia.
6. Repetir com extractos verdadeiros de BAI, BFA e BIC, sem dados pessoais.

Para a QA automática (#856), criar nas duas escolas pagamentos em dinheiro para o aluno QA e para outro aluno. Pagamentos com comprovativo não servem: o `diretor` não os vê, por uma regra anterior.

## O que mudou

| Área | Comportamento novo | Ficheiro |
|---|---|---|
| Conciliação | Actor vem da sessão; exige papel financeiro na escola; só aceita créditos do extracto; o valor tem de ser igual ao saldo da mensalidade | `supabase/migrations/20280326000100_harden_confirmar_conciliacao_authz.sql` |
| Conciliação | Cria e liquida um registo em `pagamentos` pelas RPC canónicas; antes só marcava a mensalidade como paga | mesma migração |
| Estorno de conciliação | A linha do extracto volta a `pendente` e pode ser conciliada outra vez | `supabase/migrations/20280326000250_conciliacao_reabre_apos_estorno.sql` |
| Fluxo mensal | Caixa = pagamentos liquidados menos estornos; leitura directa do ledger; exige papel financeiro ou `diretor` | `supabase/migrations/20280326000200_fluxo_mensal_caixa_canonica.sql` |
| Relatórios | As 13 rotas em `api/financeiro/relatorios/**` exigem cargo | `K12_RELATORIOS_FINANCEIROS_ROLE_GROUP` em `apps/web/src/lib/roles.ts` |
| Relatórios | `resumo`, `despesas` e `escolar/full` não tratam dívida como despesa; `escolar/full` devolve 500 se uma consulta falhar | rotas respectivas |
| Ecrã | "Saídas" passou a "Estornos"; as despesas aparecem como não registadas | `components/secretaria/relatorio-financeiro/TabFluxo.tsx` |

## Já verificado

- `tsc --noEmit` em `apps/web`: sem erros.
- `financeiro-conciliacao-authz-contract.spec.mjs`: 4 testes passam. São sobretudo verificações do texto das rotas.
- `supabase/ops/tests/financeiro_conciliacao_fluxo_caixa.sql` em PostgreSQL 16 descartável: 26 verificações passam. **As RPC canónicas de pagamento e a função de papéis são versões reduzidas nesse teste.** Não prova a integração com os triggers reais.

## Testes a fazer

Usar `klasse-homologacao`, com sessões autenticadas de duas escolas. Confirmar primeiro que o esquema tem as mesmas funções da produção.

### 1. Migrações
- [x] Aplicar `…000100` e depois `…000200`.
- [ ] Medir `EXPLAIN ANALYZE` da vista com volume semelhante ao da produção (cerca de 32 mil linhas no ledger).

### 2. Conciliação (`POST /api/financeiro/conciliacao/confirmar`)
O ecrã de conciliação usa `/settle`, não esta rota; testar por chamada directa.

| Caso | Esperado |
|---|---|
| Financeiro da escola, valor igual ao saldo | 200; um pagamento `settled`, uma alocação, um crédito no ledger, mensalidade `pago` |
| Repetir o mesmo pedido | 422; nenhum pagamento novo |
| Dois pedidos simultâneos | Um 200 e um 422 |
| Conciliação e pagamento no balcão do mesmo aluno, em simultâneo | Sem deadlock e sem pagamento duplicado |
| RPC directa com `p_escola_id` de outra escola | `ok: false`, sem escritas |
| Professor e aluno | 403 |
| Linha de débito, ou valor diferente do saldo | 422 com motivo claro |
| Existe mensalidade anterior em aberto | 422 com a mensagem da ordem de dívida |
| Estornar um pagamento conciliado e conciliar a mesma linha com outro aluno | A linha reabre; é criado um pagamento novo; o anulado mantém-se |
| Sem mensalidade | 200; pagamento sem alocação |
| Extracto de um mês anterior | `data_pagamento` igual à data do extracto |

- [ ] Verificar efeitos dos triggers de `pagamentos`: SMS ao encarregado, recibo e aviso "Novo comprovativo recebido". Usar contactos de teste.
- [ ] Ver como os ecrãs mostram `evidence_url = extrato-bancario:<id>`, que não é um ficheiro.
- [ ] Ver em que dia entra no fecho de caixa: `day_key` é o dia da conciliação, não o do extracto.

### 3. Relatórios
- [ ] Secretaria, financeiro, `admin_financeiro`, `admin_escola`, `diretor` e Super Admin acedem.
- [ ] Professor, aluno e `diretor_pedagogico` recebem 403 nas 13 rotas. Confirmar que nenhum ecrã destes perfis dependia delas.
- [ ] Entradas menos estornos coincidem com a soma por SQL dos movimentos `referencia_tabela = 'pagamentos'`.
- [ ] Um estorno aparece no mês em que foi feito.
- [ ] Ecrã `relatorios/mensal-escolar`: separador de fluxo, PDF e Excel, em desktop, telemóvel e modo escuro.

## Ordem de rollout

1. Migrações. 2. Aplicação. Na ordem inversa, a dívida dos alunos aparece como "Estornos".

## Decisões do David

1. **RLS do ledger:** a política `financeiro_ledger_select` deixa qualquer membro da escola, incluindo professores e alunos, ler todo o ledger pela API do Supabase. As rotas e a vista estão protegidas; a tabela não. Alterar RLS exige autorização e revisão dos leitores (extrato do aluno, por exemplo).
2. **11 pagamentos anulados ou rejeitados (39.000 Kz)** têm crédito no ledger sem estorno e contam como recebidos. Requer correcção de dados.
3. **MV antiga de fluxo mensal:** o cron está inactivo e já não tem leitores. Pode ser removida depois da homologação.

## CI

Os dois jobs `full-schema` falham com `cannot change return type of existing function` logo após `20261128020002`, antes de chegar às migrações desta PR. Ver #510. O histórico não é corrigido aqui. Atenção: o workflow **Cloudflare Homologação** recusa candidatos com jobs vermelhos, por isso não aceita esta PR enquanto estes dois falharem.
