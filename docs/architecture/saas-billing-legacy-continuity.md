# Legacy subscription continuity

Reuse existing school billing workspace and Super Admin subscription drawer. Always expose available plan, value, bank coordinates and payment history; show an explicit unconfigured-calendar state instead of interpreting old renewal dates as debt. For manually recorded subscriptions, suggest only the recorded start date (editable), require explicit duration and first charge, and do not issue charges before Luanda's current date. Published CRM calendars remain authoritative; if absent complete the existing CRM commercial terms first. Previously confirmed legacy payments are retained without new allocation or commission; first charge must follow the last confirmed period. Pending proofs or overlapping periods block initialization for review. No automatic backfill, inferred debt, fabricated contracts, or new payment table. Existing billing RPC, roles and RLS remain in use. No production data changes in this PR.

### Escolas activas sem assinatura
- O Super Admin encontra essas escolas em Cobranças > Escolas sem assinatura.
- O formulário exige valor negociado, início, primeiro vencimento e duração; não aplica preço global, não altera o plano e não cria dívida anterior.
- `supabase/ops/patches/saas_billing_legacy_activation.sql` é um candidato incremental dependente dos patches de billing e continuidade já instalados. Aplicar antes do deployment, sem replay histórico.
- A RPC usa a autorização canónica, bloqueia a escola, recusa históricos ou CRM vinculados e chama `saas_billing_start` na mesma transacção. Retomas com condições idênticas não duplicam a assinatura. A primeira mensalidade permanece pendente até confirmação.
- A taxa de activação não é uma mensalidade e não é emitida automaticamente por este fluxo. Cobranças de activação anteriores exigem revisão comercial.
- A inicialização em lote deixa de atribuir preços às escolas K12; a formação conserva o fluxo existente.
- Antes de integrar: executar testes de contrato em PostgreSQL 17 sobre o esquema efectivo, validar permissões/concorrência e homologar a UI. Não executar o candidato sobre produção para testar.
