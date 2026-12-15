# KLASSE Assist — Domain Intelligence

Branch: `feat/assist-domain-intelligence`  
Base: PR #694 (`refactor/canonical-operational-assistance`)

## Objectivo

Consolidar a inteligência operacional do KLASSE Assist sobre os contratos canónicos de prontidão de propinas já existentes, sem duplicar regras de negócio no frontend e sem alterar componentes visuais nem o host transversal de assistência.

## Concorrência e idempotência

| Ponto de escrita | Mecanismo | Cliente |
|---|---|---|
| Preço `update_price` | Compare-and-set `expected_valor_base` → **409** se stale | `classifyWriteConflict` → refresh + retry |
| Import `execute_student_staging` | `stagingRevision` + 40001/40P01 → **IMPORT_RETRY** | refresh lote + retry |
| Reconcile finance pendencias | Prior report → **RECONCILIATION_REQUIRED** (nunca DELETE); `p_idempotency_key` opcional | sem retry silencioso; chave evita insert duplicado |
| `afterCanonicalWrite` | Invalidação S4/S5 idempotente + re-read PostgreSQL | seguro sob chamadas concorrentes |

Helpers:
- `apps/web/src/lib/assist/write-concurrency.ts` — `classifyWriteConflict`
- `supabase/migrations/20280207000300_assist_reconcile_idempotency.sql` — ledger de chaves

Testes: `apps/web/tests/unit/assist-write-concurrency.spec.ts`

## Escopo coberto nesta branch

- Preview de impacto no servidor
- Classes/cursos/matrículas abrangidos + própria/herdada
- Evidência factual
- Revalidação pós-escrita + invalidação S4/S5
- Reconciliação transaccional de pendências de importação
- Elegibilidade de rematrícula no ano de destino
- Suite unitária multi-tenant / permissões / performance
- Concorrência / idempotência nos escritores canónicos restantes

## Ainda por fechar

- Fixture hosted seis actores + JWT HTTP reais
- Testes de falso positivo end-to-end em homologação

## Regras invioláveis

- PostgreSQL = fonte única de verdade
- Reutilizar escritores e resolvedores canónicos
- Não confundir gravação bem-sucedida com resolução efectiva
- Não estimar quantidades de alunos
- Não alterar pagamentos históricos automaticamente
- SQL apenas incremental
- Sem alteração a componentes visuais nem ao host transversal
