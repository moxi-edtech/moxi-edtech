# Fiscal Provider worker — phase 3 foundation (sandbox)

Status: versioned proposal; no production application, no scheduler, no external call. Only mock/sandbox connections can be claimed. Existing fiscal, financial and native-engine tables keep their columns and writers; the only change outside the provider tables is the approved settlement trigger on pagamentos (below).

## Model

- `fiscal_operations` stays the immutable request and outbox (append-only; its `status` records admission only).
- `fiscal_operation_processing` holds all mutable processing state, one row per operation, created atomically with the request by trigger: `queued → leased → succeeded | failed | retry | reconcile | dead`.
- `fiscal_operation_events` is append-only and written in the same transaction as every transition (`enqueued`, `claimed`, `reclaimed`, `succeeded`, `failed`, `retry_scheduled`, `reconcile_scheduled`, `dead`) with fencing token, attempt, worker and mode.
- Both tables are RLS-enabled and private to `service_role`; school users cannot read them. A guard trigger pins identity, keeps terminal states final, prevents fencing/attempt regression and forged rows.

## Lifecycle contract

- `fiscal_provider_claim_sandbox(worker, lease 15–600 s, limit 1–50)` claims due work with `SKIP LOCKED` (concurrent workers never share an operation), increments the fencing token and share-locks the connection so claim and disable serialize. Disabled connections are never claimed.
- An expired lease is never re-issued blindly: the previous attempt may have reached the provider, so it is reclaimed in **reconcile** mode with a new token.
- `fiscal_provider_complete_sandbox(operation, token, outcome, …)` accepts only the current token; a stale holder gets `FISCAL_LEASE_FENCED`. The token, not the wall clock, is the authority.
- Outcomes: `issued` (requires the provider document reference) → succeeded; `rejected` → failed; `retryable` (provider provably not reached) → retry, or stays reconcile in reconcile mode; `unknown` → reconcile; `not_found` (reconcile only, provider proved non-issuance) → retry. Exponential backoff 30 s … 1 h. After 8 attempts, or an exhausted expired lease, the operation is `dead`: manual resolution, never another automatic attempt.

## Worker (TypeScript)

`apps/web/src/lib/fiscal/providers/worker.ts` (`processFiscalSandboxBatch`) and `postgres-work-store.ts`. Sequential, bounded batch; per-call timeout must leave half of the lease. Connection and request snapshot are loaded server-side from the outbox; identity (operation id, idempotency key, document type) comes from row columns, never from the payload; amounts must be decimal strings. A failure after the provider call started is `unknown`, never `retryable`. Resolution failures (disabled connection, tenant mismatch, production) never reach the provider. Not registered in Inngest or any route.

## Evidence (CI, disposable PostgreSQL 17)

- `fiscal_provider_pg17_worker_assert.sql`: privileges/RLS, bounded arguments, fencing, expiry → reconcile, backoff, audit trail, unknown never re-issued, rejection final, attempt exhaustion, disabled connection, regression/forgery guards.
- `fiscal_provider_pg17_concurrency.sql` K1–K4 (two real sessions, blocking proven): concurrent claims receive distinct work without waiting; a stale holder waits for the reclaim and is fenced; the current holder completing after expiry beats a reclaimer; claim waits for an in-flight disable and claims nothing.
- `fiscal-provider-worker.spec.ts` (decisions) and `fiscal-provider-worker-pg.spec.ts` (real lifecycle against PG17, including crash before and after the provider issued: the second recovers the same document, no second issuance).

## Manual resolution of dead operations (candidate 20280326000300)

- Authority: only an active Super Admin session. `fiscal_provider_resolve_dead_sandbox` is SECURITY DEFINER, derives the actor from `auth.uid()` and re-checks `public.is_super_admin()`; `service_role` cannot execute it and cannot leave `dead` by updating the row (guard: a status change out of `dead` must point to the resolution taken for that exact fencing token and attempt count, so older decisions cannot be replayed).
- Decisions (reason 10–1000 characters, idempotency key mandatory): `requeue_reconcile` → reconcile; `confirm_not_issued` (evidence reference) → retry in issue mode; `confirm_issued` (evidence plus provider document id and number) → succeeded; `abandon` → failed with `MANUAL_ABANDONED`. Each decision is an append-only `fiscal_operation_resolutions` row (actor, role, company, reason, evidence, before/after status, previous error, token, attempts) plus a `resolved` event, in one transaction.
- Concurrency: decisions serialize on the processing row; a second decision on the same operation is refused (`FISCAL_OPERATION_NOT_DEAD`); a double submit with the same key returns the first decision; the same key with different content or another actor is a conflict.
- Supervised attempt: the attempt counter is not reset, so after a decision the worker makes one attempt and any non-final outcome (including a `not_found` proof) returns the operation to `dead` for the next decision. Nothing is re-issued automatically after exhaustion.
- Super Admin API (caller session, `no-store`, no service role): `GET /api/super-admin/fiscal/operacoes-mortas` (keyset page ≤ 50) and `POST /api/super-admin/fiscal/operacoes-mortas/{operationId}/resolucao`. Screen: Super Admin → Saúde da rede → separador Fiscal (queue, reason, evidence and document fields per decision; one idempotency key per opened form, so a retried submit is never a second decision). School users cannot read the resolutions ledger.
- Evidence: `fiscal_provider_pg17_resolution_assert.sql` D1–D9, races K5–K6 in `fiscal_provider_pg17_concurrency.sql`, `fiscal-provider-dead-resolution.spec.ts`, and the PG17 integration case "Super Admin confirms non-issuance, the worker issues once". The PG17 fixture models `auth.uid()`, `profiles` and `is_super_admin()` with the same body as main; the real Supabase auth path , the HTTP routes and the rendered screen are not exercised in CI (the screen logic and wiring are covered by `fiscal-provider-dead-resolution-ui.spec.ts`).

## Atomic payment → fiscal outbox (candidate 20280326000400)

- Approved approach (2026-12-20): a trigger on `pagamentos`, so every settlement writer (balcão, Kwik/webhooks, comprovativos) is covered without changing any writer, column or existing trigger. Two `AFTER` triggers with `WHEN` clauses fire only when a row is inserted as `settled` or its status changes to `settled`; every other write costs nothing.
- The SECURITY DEFINER function resolves the school's primary active binding (`fiscal_escola_bindings`: `is_primary`, `effective_to IS NULL`, `effective_from <= today`) and share-locks its active sandbox mock connection. No binding or connection: no-op (all schools today). Otherwise it calls `fiscal_provider_enqueue_sandbox` in the same transaction: source `payment`/payment id, `FR`, key `payment:<id>:FR`. Rolling back the payment rolls back the request.
- One FR per payment: re-settlement after a void finds the existing request and does nothing (reversals and credit notes are a separate gate). Zero or negative amounts are skipped. Amounts with more than two decimals are never rounded: for a connected school the settlement fails with `FISCAL_PAYMENT_AMOUNT_INVALID`.
- Snapshot: issue date = payment date, else the settlement date in Luanda, else `day_key`; AOA; one line with the exact amount. Placeholders until partner homologation: tax rate 0 without exemption code, customer "Consumidor final" / 999999999 (same fallback as the native adapter).
- The native adapter still emits after commit, as today. A school with an active sandbox Plug therefore gets a native document and a simulated one; choosing one issuer per school is the activation gate. Existing settled payments are not backfilled.
- Cost: one primary-key/indexed lookup on `fiscal_escola_bindings` per settlement; nothing on other writes. Applying the reviewed SQL candidate would take a brief lock on `pagamentos` to create the triggers.
- Evidence: `fiscal_provider_pg17_payment_assert.sql` P1–P7 (exact snapshot, atomic rollback, only the transition to settled, no duplicates on re-settlement, schools without Plug or with ended/future bindings untouched, disabled connection, no rounding), races K7–K8 (settlement vs disable both ways, blocking proven), and the PG17 integration case where a settled payment is issued by the worker. The fixture models only the `pagamentos` columns the trigger reads; the real table's other triggers are not exercised.

## Not covered (separate gates)

Scheduler/Inngest activation, official documents and webhook events, credit notes and payment reversals, one issuer per school (native vs Plug) at activation, tax/exemption mapping, private credentials, real partner adapter, resolution history view for Super Admin, authenticated read projections, full migration-history replay and hosted advisors.

## Incremento P0 — contrato escolar M21 (2026-12-30)

`school-m21-v1` é um formato interno versionado, não o contrato da API Ulemo. O worker
valida o snapshot imutável antes de chamar o mock; vincula `empresaId` ao row carregado
pelo backend, exige referência de reconhecimento e classificação de cada serviço e mapeia
somente a propina explicitamente elegível para `M21` (0%). O snapshot preserva as referências
para auditoria. A mera presença de um indicador não comprova elegibilidade: o futuro
produtor deve obter esses dados a partir de configuração aprovada e fontes financeiras
canónicas, nunca de input arbitrário de um cliente. Referência: CIVA art. 12.º n.º 1 al. l)
e [anexos da AGT](https://portaldoparceiro.minfin.gov.ao/doc-agt/doc-agt/2/anexos.html).

- FT: prestação de serviço ainda não liquidada, sem factura anterior. FR: prestação e
  liquidação integral simultâneas, sem factura anterior. Referência de pagamento e total
  integral obrigatórios em FR. RC, NC, ND, adiantamentos, pagamentos parciais, serviços
  acessórios, descontos e outros regimes estão deliberadamente fora deste primeiro contrato.
- Quantidades inteiras positivas e cêntimos exactos (BigInt); não se inventa regra de
  arredondamento para outros impostos. Cliente identificado, NIF facultativo no contrato
  interno; a validação cadastral e as regras específicas do adquirente são gates futuros.
- Versão desconhecida ou snapshot inválido nunca entra no parser de simulação legado.
  O trigger de pagamentos existente continua produzindo apenas o formato legado **mock**;
  não se atribui M21 a pagamentos antigos nem se altera nenhuma migração.
- Respostas do mock com tipo, moeda, total, identificadores ou marca de simulação
  divergentes são `unknown` (reconciliação, sem nova emissão automática). Aplica-se
  também à recuperação após timeout. O resultado não substitui a prova de validação AGT.
- A PR permanece sandbox-only: sem novo trigger, sem scheduler, sem migração hospedada,
  sem fornecedor real, sem novos grants. O mapeamento FT/FR é uma política conservadora
  para propina elegível, não uma cobertura de todo o regime. O próximo gate é implementar
  produtor autenticado/tenant-bound com prova de serviço, não duplicação e elegibilidade,
  obter contrato Ulemo e integrar documentos oficiais, série, validação AGT, NC e contingência.

## Incremento P0 — adquirente fiscal identificado (IRPS, 2026-12-30)

A Lei n.º 12/26, de 29 de Dezembro, art. 47.º n.º 3 e 4, condiciona as deduções
de educação à documentação electrónica e contempla despesas do titular e dependentes.
Ver [Diário da República, I Série 246, p. 10322](https://diariodarepublica.gov.ao/dr/i-serie/2026/246/pdf#page=28).
Isto não faz de todos os bens escolares serviços isentos de IVA nem garante a dedução
de um documento. A [AGT distingue o adquirente identificado do genérico 999999999](https://portaldoparceiro.minfin.gov.ao/doc-agt/doc-agt/2/servicos/servicos_solicitar_registo.html).
O NIF de nacionais corresponde ao BI; a AGT também atribui números sequenciais
(DP 245/21, art. 5.º). Não se assume que um regex comprova a validade cadastral.

### Contrato interno school-m21-v2 (sandbox, sem activação)

- O adquirente é uma pessoa singular doméstica identificada, responsável pela despesa
  ou aluno que suporta a própria despesa. Nome, NIF não genérico, país AO, referência
  canónica da pessoa, referência de validação cadastral e papel obrigatórios.
- Cada linha de propina liga o serviço ao beneficiário (studentPersonReference),
  à mesma pessoa adquirente (acquirerPersonReference) e à prova da responsabilidade
  financeira (responsibilityReference). Um documento pode abranger irmãos com o mesmo
  adquirente; responsáveis diferentes exigem operações distintas, cuja não sobreposição
  deverá ser provada na admissão. O NIF de um menor nunca é escolhido por omissão.
- Só nome e NIF chegam ao request do mock; referências de auditoria permanecem no
  snapshot imutável do outbox. V1 e formato legado continuam legíveis em sandbox,
  sem promoção implícita a V2, sem reprocessamento. O produtor de pagamentos legado
  não passa a produzir V2 por esta alteração.
- As referências são **atestados internos**, não prova verificada pelo parser. Antes
  de admitir V2 a partir de dados reais, o produtor canónico transaccional tem de
  resolver empresa/escola, pessoa, vínculo, responsabilidade pelo título específico,
  NIF activo, identidade, elegibilidade M21 e não duplicação de FT/FR. Um utilizador
  não pode fornecer essas referências arbitrariamente. Nenhum endpoint foi criado.
- O mesmo outbox, worker e registo idempotente são reutilizados. Sem novas queries,
  serviços, dependências, schema, grants, triggers ou jobs; custo do parser linear
  nas linhas (limite 200). UI e acesso do encarregado: fora do contrato desta etapa.
- Verificação local: 24/24 testes de foundation/worker (Node 24 com transform-types;
  extensões de imports adaptadas apenas na cópia temporária). Caso PG17 adicional
  incluído no workflow existente: snapshot/alteração do NIF em replay/reemissão.
  PG17, CI completa e homologação do fornecedor não verificados localmente.

### Gates ainda bloqueantes para produção

1. P0: produtor canónico ligado às cobranças, com identidade/adquirente e vínculo
   por escola confirmados no servidor; validação cadastral e ACL/RLS negativas.
   A fonte actual de pagamento não comprova se houve factura prévia, adiantamento
   ou liquidação parcial; não alterar a migração histórica.
2. P0: séries reconhecidas e numeração, contrato/autorização do fornecedor, comunicação
   e confirmação AGT, reconciliação durável (mock em memória não é prova de não emissão),
   contingência, notas de crédito ligadas ao documento original, isolamento de credenciais
   e exclusividade de emissor. Confirmar contrato técnico da AGT/partner de 2027.
3. P1: portal e exportação anual de documentos fiscais efectivamente validados, com
   autorização individual do adquirente, não apenas a relação com o aluno.
4. Não aplicar migrações nem activar pagamentos/scheduler/fornecedor em produção.

## Adquirente avulso e habitual — candidato de implementação (sandbox)

Mapa canónico: `BalcaoAtendimento.useCheckout` → `/api/secretaria/pagamentos/processar`
→ `/api/secretaria/balcao/pagamentos` (uma linha) ou
`financeiro_registrar_pagamentos_secretaria_batch` (lote). A chave do checkout em lote
não inclui p_meta (migration 20261007193000, v_fingerprint) e o RPC individual pode
devolver um pagamento existente pela chave (20261007113531). Logo não basta adicionar
NIF à metadata nem incluir terceiro apenas na interface.

- V3 preserva V1/V2, admite pessoa ou organização patrocinadora, mapeia M21 apenas
  para propina previamente classificada; não declara a elegibilidade IRPS da empresa.
- O componente reutilizável AcquirerSelectionField permite escolher uma pessoa já
  registada, outra pessoa ou empresa, incluindo o próprio aluno, e guardar como habitual
  opcionalmente. Não foi ligado ao balcão/perfil para não introduzir um campo que
  pareça emitir documentos ou guardar dados sem uma operação segura.
- Candidato SQL fora de migrations: catálogo por escola/NIF, preferência por aluno,
  declaração imutável por chave de checkout/actor. Avulso não cria entrada no catálogo;
  guardar explicitamente cria/reutiliza o contribuinte. Nenhuma relação académica
  é alterada. RLS habilitada, grants de tabela revogados, RPCs com sessão e papel
  escolar, aluno na escola e mock activo; procura por NIF exacto. Identidade e
  responsabilidade declaradas ainda NÃO são prova cadastral ou autorização fiscal.
- A transacção do pagamento ainda não consome esta declaração. Próximo gate é
  ligar o ID da declaração ao escritor canónico individual/lote atomicamente,
  incluir o adquirente no fingerprint e provar replay/rollback/escopo em PG17
  real e homologação. Sem guardar NIF em meta de pagamento ou chamar fornecedor.
  A preferência também necessita ecrã do perfil financeiro e política de retenção,
  correcção e revogação; antes de usar dados reais, rever privilégios e o helper
  de papéis com o schema instalado. O candidato não é aprovado para aplicar.
- Verificação: 27 testes locais de foundation/worker/acquirer com Node 24 (imports
  adaptados só na cópia temporária). Caso SQL candidato incluído no job PG17
  descartável, não executado localmente; componente não renderizado/testado localmente.
  Sem mudança de pagamento, sem nova dependência, sem scheduler, sem produção.

## Checkout fiscal atómico — candidato P0 (sem aplicação remota)

Reutiliza os RPCs financeiros canónicos individual e lote através de wrappers
SECURITY INVOKER (preserva sessão/RLS do lote). A reserva privada usa o contexto
autorizado e a declaração normalizada, e compara também o pedido financeiro
completo (JSONB exacto, sem hash truncado). O ID opaco da declaração, não o NIF,
vai no meta; um trigger valida a escola, aluno, actor, chave, mensalidade,
valor e método e grava o vínculo por pagamento. O wrapper confirma todos os
IDs devolvidos pelo escritor, incluindo em replay. Erro em qualquer etapa ou
rejeição JSON do lote desfaz a reserva e eventuais escritas. A actualização
posterior do vínculo/identidade financeira é bloqueada pelo trigger.

O trigger de outbox sandbox existente reutiliza a declaração privada no
`customer` apenas para pagamentos vinculados; não atribui M21 e não é prova
de elegibilidade, emissão real ou validação cadastral. Uma ligação desactivada
ou substituída nunca redirecciona o pedido para outra empresa. Pagamentos
legados continuam no caminho anterior; nenhum SQL histórico foi modificado.

O balcão passa a apresentar o selector apenas com flags
`NEXT_PUBLIC_FISCAL_ACQUIRER_SANDBOX=1` e `FISCAL_ACQUIRER_SANDBOX=1`,
e leitura escolar autorizada. O checkout individual delega a selecção
canónica e o lote chama o wrapper; falha de contexto no sandbox não faz fallback.
O fingerprint cliente inclui o adquirente, com trava contra duplo clique;
uma tentativa fiscal não confirmada não gera outra chave automaticamente.
As flags devem permanecer desligadas em produção.

Provas propostas no job PG17: dois escritores SQL históricos exactos e hotfix
de escopo, com tabelas e helpers mínimos de fixture; replay, mudança de NIF,
alteração de valor, rollback de lote, isolamento e vínculo ao outbox. Não é
replay integral do schema real; a aplicação de pagamento/autoridade de papel
é modelada por fixtures. O candidato permanece fora de migrations até revisão,
homologação do esquema instalado e aprovação explícita. O perfil financeiro e
a busca de patrocinador por NIF ainda não ligados; selector de habitual ou
manual está ligado ao balcão. Os outros pontos de cobrança, retenção de
identidade, reconciliação de reabertura e certificação continuam gates.

## CI reconciliation — 2026-12-30

PR #469 at `146827e7`: the merge-ref CI identified duplicate versions 20280326000100–20280326000400 between four fiscal sandbox SQL files and unrelated financial migrations already on main (Migration Ledger Guard, Connect provisioning and Connect migration/full-schema contract). The fiscal files do not exist on main; move all four byte-for-byte to `supabase/ops/candidates/` and apply them explicitly, in the same order, in both disposable PG17 jobs. They are **not deployable migrations**. The published financial migrations, historical replay and guards remain untouched. Do not assign deployment versions until reviewed against the installed ledger and authorized. Theme Switcher Guard reported three fixed-neutral classes in the fiscal selector; replace them with semantic `bg-card` and `border-border` without changing behavior or gold focus.

The unrelated full replay also fails at `20261128020002_fix_tenant_profiles_by_ids_role_cast.sql` (42P13, changed OUT row type); this file is byte-identical on main and the PR HEAD. It precedes all fiscal SQL and is not a reason to skip or weaken replay checks. Revalidate after reconciliation; evidence in the PR timeline.
