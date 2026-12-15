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

## Novo contrato (esta branch)

### SQL

- `klasse_private.school_domain_impact_rows(p_escola_id, p_ano_letivo)`  
  Projecção factual de impacto: rule_source (`own` | `inherited` | `catalog` | `missing`), rule_id, valores, `matriculas_activas` (contagem real, nunca estimada), missing_type.

- `public.get_school_domain_intelligence(p_escola_id, p_ano_letivo)`  
  API pública de inteligência. Mesmo fence de autorização da #694. Devolve snapshot_version + agregados de impacto + items.

### TypeScript

- `apps/web/src/lib/assist/domain-intelligence.ts`  
  Reader único. Zero fallback, zero estimativa.

## Escopo coberto nesta fundação

- Preview de impacto calculado no servidor
- Identificação das classes, cursos e matrículas efectivamente abrangidos
- Distinção entre regras próprias e herdadas (e catálogo / missing)
- Evidência factual das pendências (matriculas_activas e missing_type)

## Ainda por fechar nesta branch

- Revalidação efectiva após operações de escrita (ligar ao cache existente)
- Prevenção de falsos positivos em importação e elegibilidade de rematrícula
- Reconciliação transaccional das pendências de importação
- Validação da elegibilidade de rematrícula no ano lectivo de destino
- Tratamento de concorrência, idempotência e alterações de versão nos escritores
- Suite completa de isolamento multi-tenant, permissões e performance

## Regras invioláveis

- PostgreSQL = fonte única de verdade
- Reutilizar escritores e resolvedores canónicos
- Não confundir gravação bem-sucedida com resolução efectiva
- Não estimar quantidades de alunos sem evidência
- Não alterar pagamentos históricos automaticamente
- Preservar RLS, atomicidade, auditoria e integridade financeira/académica
- SQL apenas incremental (sem replay de migrações históricas)
- Não alterar componentes visuais nem o host transversal de assistência
