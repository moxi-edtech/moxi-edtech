# KLASSE Assist — Domain Intelligence

Branch: `feat/assist-domain-intelligence`  
Base: PR #694 (`refactor/canonical-operational-assistance`)

## Objectivo

Consolidar a inteligência operacional do KLASSE Assist sobre os contratos canónicos de prontidão de propinas já existentes, sem duplicar regras de negócio no frontend e sem alterar componentes visuais nem o host transversal de assistência.

## Contratos

### Fundação — `20280207000100_assist_domain_intelligence.sql`
- `klasse_private.school_domain_impact_rows`
- `public.get_school_domain_intelligence`

### Revalidação / importação / rematrícula — `20280207000200_assist_revalidation_and_rematriculation.sql`
- `public.reconcile_import_finance_pendencias`
- `public.get_rematriculation_eligibility`

### TypeScript
- `domain-intelligence.ts`, `revalidate.ts`, `after-canonical-write.ts`
- `import-finance-reconcile.ts`, `rematriculation-eligibility.ts`
- `write-revalidation-contract.ts`

### Escritores canónicos ligados
- `api/escola/[id]/admin/servicos` → `revalidate_required` após preço
- `api/migracao/alunos/importar` → `revalidate_required` após import
- Cliente: `afterCanonicalWrite` = `invalidateSetupStateCache` + `revalidateDomainIntelligence`

## Suite multi-tenant / permissões / performance

### Unit (`apps/web/tests/unit/assist-domain-intelligence.spec.ts`)
Correr:
```bash
cd apps/web && node --test --import tsx tests/unit/assist-domain-intelligence.spec.ts
```
Cobre:
- contrato `revalidate_required`
- rejeição de ano inválido antes de RPC
- contagens factuais (soma items = agregado)
- reconcile fail-closed (`RECONCILIATION_REQUIRED`)
- elegibilidade de rematrícula sem RPC em ano inválido
- ordem fence SQL (tenant antes da projecção)
- SQL de elegibilidade sem mutação de pagamentos
- reconcile sem DELETE de diagnósticos
- writers devolvem obrigação de revalidação
- `afterCanonicalWrite` invalida cache antes de releitura
- projecção set-based (sem LOOP por oferta)

### SQL homologação (`supabase/tests/assist_domain_intelligence_acl.sql`)
- Transacção descartável + ROLLBACK
- Presença estrutural das RPCs
- Fail-closed sem sessão
- Orçamento de performance documentado (≤250 ms em fixture vazia quando o harness injecta claims)

Gates ainda dependentes de fixture hosted com seis actores (admin, DG, secretaria, financeiro, professor, aluno) em Alfa/Beta — alinhar ao ensaio `canonical_tuition_six_actors_acl_passed` da #694.

## Escopo coberto
- Preview de impacto no servidor
- Classes/cursos/matrículas abrangidos + própria/herdada
- Evidência factual
- Revalidação pós-escrita + invalidação S4/S5
- Reconciliação transaccional de pendências de importação
- Elegibilidade de rematrícula no ano de destino
- Suite unitária de isolamento / permissões / performance (fonte + contrato)

## Ainda por fechar
- Fixture hosted seis actores + JWT HTTP reais para as novas RPCs
- Concorrência/idempotência nos restantes pontos de escrita
- Testes de falso positivo end-to-end em homologação

## Regras invioláveis
- PostgreSQL = fonte única de verdade
- Reutilizar escritores e resolvedores canónicos
- Não confundir gravação com resolução
- Não estimar quantidades de alunos
- Não alterar pagamentos históricos
- SQL apenas incremental
- Sem alteração a componentes visuais nem ao host transversal
