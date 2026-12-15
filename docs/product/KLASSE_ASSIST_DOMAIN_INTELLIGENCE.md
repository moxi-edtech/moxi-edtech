# KLASSE Assist — Domain Intelligence

Branch: `feat/assist-domain-intelligence`  
Base: PR #694 (`refactor/canonical-operational-assistance`)

## Objectivo

Consolidar a inteligência operacional do KLASSE Assist sobre os contratos canónicos de prontidão de propinas já existentes, sem duplicar regras de negócio no frontend e sem alterar componentes visuais nem o host transversal de assistência.

## Contratos reutilizados (#694)

- `klasse_private.school_tuition_readiness_rows`
- `public.get_school_tuition_readiness`
- `public.financeiro_resolver_preco_v1`
- Fence exacto de tenant / sessão viva / papel / cerca pedagógica
- Cache de contexto actor/tenant/sessão e `OperationalResolutionHost`

## Contrato de inteligência (fundação)

### SQL — `20280207000100_assist_domain_intelligence.sql`

- `klasse_private.school_domain_impact_rows(p_escola_id, p_ano_letivo)`  
  Projecção factual de impacto: rule_source (`own` | `inherited` | `catalog` | `missing`), rule_id, valores, `matriculas_activas` (contagem real), missing_type.

- `public.get_school_domain_intelligence(p_escola_id, p_ano_letivo)`  
  API pública. Mesmo fence da #694. Devolve snapshot_version + agregados + items.

### TypeScript

- `apps/web/src/lib/assist/domain-intelligence.ts` — reader único, zero estimativa.

## Revalidação, reconciliação e elegibilidade

### SQL — `20280207000200_assist_revalidation_and_rematriculation.sql`

- `public.reconcile_import_finance_pendencias(p_escola_id, p_import_id, p_expected_imported, p_pendencias)`  
  Inserção transaccional. Se já existir relatório para o lote → `IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED`. Nunca apaga diagnóstico anterior.

- `public.get_rematriculation_eligibility(p_escola_id, p_aluno_id, p_ano_destino)`  
  Elegibilidade no ano de destino apenas. Origem académica + serviço SERV_REMATRICULA. Não cria matrícula nem altera pagamentos históricos.

### TypeScript

- `apps/web/src/lib/assist/revalidate.ts` — `revalidateDomainIntelligence` (gravação ≠ resolução).
- `apps/web/src/lib/assist/import-finance-reconcile.ts` — `reconcileImportFinancePendencias`.
- `apps/web/src/lib/assist/rematriculation-eligibility.ts` — `checkRematriculationEligibility`.

## Escopo coberto

- Preview de impacto calculado no servidor.
- Identificação das classes, cursos e matrículas efectivamente abrangidos.
- Distinção entre regras próprias e herdadas.
- Evidência factual das pendências.
- Revalidação efectiva após operações de escrita.
- Reconciliação transaccional das pendências de importação.
- Validação da elegibilidade de rematrícula no ano lectivo de destino.

## Ainda por fechar nesta branch

- Ligação explícita dos escritores canónicos (preço, import route) à revalidação + invalidação do cache S4/S5.
- Suite de isolamento multi-tenant, permissões e performance.
- Tratamento fino de concorrência/idempotência/versão nos pontos de escrita restantes.
- Testes de falso positivo (import + rematrícula).

## Regras invioláveis

- PostgreSQL = fonte única de verdade
- Reutilizar escritores e resolvedores canónicos
- Não confundir gravação bem-sucedida com resolução efectiva
- Não estimar quantidades de alunos sem evidência
- Não alterar pagamentos históricos automaticamente
- Preservar RLS, atomicidade, auditoria e integridade financeira/académica
- SQL apenas incremental (sem replay de migrações históricas)
- Não alterar componentes visuais nem o host transversal de assistência
