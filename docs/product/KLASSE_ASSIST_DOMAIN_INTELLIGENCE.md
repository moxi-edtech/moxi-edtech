# KLASSE Assist — Domain Intelligence

Branch: `feat/assist-domain-intelligence`  
Base: PR #694 (`refactor/canonical-operational-assistance`)

## Objectivo

Consolidar a inteligência operacional do KLASSE Assist sobre os contratos canónicos de prontidão de propinas já existentes, sem duplicar regras de negócio no frontend e sem alterar componentes visuais nem o host transversal de assistência.

## Prevenção de falsos positivos

Suite: `apps/web/tests/unit/assist-false-positives.spec.ts`

```bash
cd apps/web && node --test --import tsx tests/unit/assist-false-positives.spec.ts
```

| Falso positivo evitado | Garantia |
|---|---|
| Gravação 2xx = pendência resolvida | `revalidate_required` obrigatório; sem flag `resolved` |
| `rule_source: missing` contado como configurado | Classificação explícita; `ofertas_sem_configuracao` / `pendencias_preco` |
| Agregado de matrículas inflado | Soma dos items = `matriculas_activas_abrangidas` |
| Diagnóstico financeiro incompleto = zero pendências | Estado `unavailable` ≠ `verified`; `ok_financeiro` exige ambos |
| Relatório prévio apagado/substituído em silêncio | `RECONCILIATION_REQUIRED`; sem `.delete()` na route |
| Já matriculado no ano destino = elegível | `eligible = source AND NOT already_enrolled` |
| Sem origem académica = elegível | `source: null` ⇒ `eligible: false` |
| CAS de preço falhado reportado como sucesso | HTTP 409 + `STALE_VERSION` |

## Concorrência e idempotência

| Ponto | Mecanismo |
|---|---|
| Preço | `expected_valor_base` → 409 |
| Import | `stagingRevision` + IMPORT_RETRY |
| Reconcile | sem DELETE; `p_idempotency_key` |
| afterCanonicalWrite | invalidação S4/S5 idempotente |

## Escopo coberto nesta branch

- Preview de impacto no servidor
- Classes/cursos/matrículas abrangidos + própria/herdada
- Evidência factual das pendências
- Revalidação pós-escrita + invalidação S4/S5
- Reconciliação transaccional de pendências de importação
- Elegibilidade de rematrícula no ano de destino
- Suite multi-tenant / permissões / performance (unitário + SQL estrutural)
- Concorrência / idempotência nos escritores canónicos
- **Testes de falso positivo**

## Ainda por fechar (hosted)

- Fixture seis actores + JWT HTTP reais em homologação
- Medição de performance com volume real sob claims de sessão

## Regras invioláveis

- PostgreSQL = fonte única de verdade
- Reutilizar escritores e resolvedores canónicos
- Não confundir gravação bem-sucedida com resolução efectiva
- Não estimar quantidades de alunos sem evidência
- Não alterar pagamentos históricos automaticamente
- SQL apenas incremental
- Sem alteração a componentes visuais nem ao host transversal
