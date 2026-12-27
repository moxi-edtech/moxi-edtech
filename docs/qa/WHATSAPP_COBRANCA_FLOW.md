# WhatsApp Flow de cobrança KLASSE (entidade/referência) — draft, desligado

Ordem de David (25/12/2026): montar o Flow de cobrança em draft desligado
com referência entidade/referência. Nada publicado, sem merge, sem SQL em
produção, sem envio real, nenhuma referência real gerada.

## O que é

Escola paga a mensalidade KLASSE dentro do WhatsApp institucional
(…9106): escreve «mensalidade»/«pagamento» → Flow `klasse_cobranca`
(7.3 / Data API 4.0) → identificação por telefone verificado → mensalidade
em aberto (escola, período, valor, vencimento, estado — tudo do billing
SaaS em runtime, zero preços no JSON) → confirmar → entidade/referência/
valor/validade gerados pelo fornecedor → DONE «aguarda confirmação».
O pagamento só fica confirmado por webhook assinado do banco/gateway;
nunca por comprovativo na conversa nem por concluir o Flow.

## Arquitectura (reutilização, sem paralelos)

- Webhook Meta único e endpoint Flow único existentes. Central e cobrança
  são ambas Data API 4.0: o despacho é pelo `kind` da sessão opaca
  (`central|cobranca`, touch único), nunca só pela versão.
- Identidade: telefone verificado único (partilhado recusado com resposta
  genérica, mesma regra do reset) + papel financeiro/admin/diretor de uma
  só escola. Não reutiliza a elegibilidade do reset (exclui
  `admin_financeiro`/`admin_escola`, quem paga).
- Billing SSOT: `saas_billing_charges` + `saas_billing_balance`; escrita
  só em `pagamentos_saas`/`saas_billing_allocations` via funções privadas
  existentes (`allocate`, `capture_confirmation`, `issue`,
  `refresh_renewal`, `queue_email`). Um só escritor financeiro.
- Referências: `klasse_cobranca_referencias`, uma activa por charge
  (claim atómico sob lock da assinatura; replay/segunda sessão devolve a
  existente; expirada liberta nova; pagamento pendente por comprovativo
  bloqueia gerar referência).
- SQL candidato não aplicado:
  `supabase/ops/candidates/whatsapp_cobranca_flow_v1.sql` (depende dos
  candidatos #923/#924 e do billing SaaS). RLS sem policies, RPCs
  `SECURITY DEFINER search_path=''`, execute só `service_role`.

## Fail-closed (camadas)

1. `WHATSAPP_COBRANCA_ENABLED` + Cloud API + Flow ID + segredos/RSA:
   sem isto, nem a entrada por palavra-chave actua.
2. Fornecedor (`WHATSAPP_COBRANCA_PROVIDER_ENABLED` + base URL https +
   API key + entidade + webhook secret): sem isto, o Flow mostra a
   mensalidade mas **não gera nem reserva referência nenhuma** e diz isso.
3. Webhook de pagamento sem segredo configurado: 503, nada confirmado.
   A recepção de confirmações assinadas é independente dos gates de emissão;
   desligar novas referências não invalida referências já emitidas. Manter o
   segredo de assinatura até reconciliar as referências activas; a RPC exige
   referência existente, valor exacto e evento idempotente.

## Contrato exigido ao fornecedor (David fornece/contrata)

Nenhum fornecedor nem número de entidade foi inventado. Para activar, o
fornecedor/banco tem de suportar (ou adaptar-se a) este contrato:

- `POST {WHATSAPP_COBRANCA_PROVIDER_BASE_URL}/references`
  Headers: `Authorization: Bearer <API key>`, `Idempotency-Key: <claim>`
  Body: `{ "entidade": "<entidade>", "amount_kz": <inteiro>, "description": "Mensalidade KLASSE" }`
  Resposta 200: `{ "entidade": "...", "referencia": "<dígitos>", "expires_at": "<ISO futuro>", "provider_ref": "..." }`
  Entidade divergente, referência inválida ou validade passada = erro,
  nada é mostrado à escola. Mesma `Idempotency-Key` tem de devolver a
  mesma referência.
- Webhook `POST /api/whatsapp/cobranca/webhook`
  Header: `x-klasse-payment-signature: sha256=<HMAC-SHA256 hex do corpo cru com o webhook secret>`
  Body: `{ "event_id": "...", "status": "paid", "entidade": "...", "referencia": "...", "amount_kz": <inteiro>, "paid_on": "YYYY-MM-DD" }`
  Respostas: 200 pago/já pago (replay idempotente), 401 assinatura,
  422 permanente (desconhecida/valor divergente/expirada — não repetir,
  reconciliação manual), 500 transitório (repetir), 503 sem segredo de assinatura.
  Pagamento feito antes da validade mas avisado depois confirma;
  referência de charge já paga por outra via é recusada
  (`already_settled`) para reconciliação manual, sem duplicar.

## Decisões/donos antes de activar

- **David**: escolher/contratar o fornecedor entidade/referência; fornecer
  entidade atribuída, base URL, API key e webhook secret (secretos só no
  servidor); confirmar formato/dígitos da entidade e validade típica.
- **David/Core**: semântica de
  `generate_partner_commission_for_saas_payment(payment, null)` (actor
  webhook, sem `auth.uid()`) — o candidato chama-a como o review e falha
  fechado se não devolver `ok`; homologar ou definir actor de sistema.
- **David/Meta**: token System User, Phone Number ID …9106, método de
  pagamento, RSA + upload, publicar o Flow, webhook/verify token,
  enrolamento de telefone verificado (sem ele ninguém é elegível).
- **Engenharia**: homologação Supabase real (401 anterior), runtime
  Cloudflare (crypto), Graph v25.0 já reconciliada na base #920 (homologação remota pendente), teste controlado com escola
  fictícia e referência de sandbox do fornecedor.

## Checklist de activação (só com ordem expressa, por esta ordem)

1. Merge desligada da pilha #920 → #923 → #924 → cobrança.
2. SQL candidatos uma vez (reset, Central, cobrança) após homologação.
3. Fornecedor contratado; secrets com gates `false`; entidade confirmada.
4. Criar/publicar Flow `klasse_cobranca` na Meta (…9106) + endpoint/RSA.
5. Webhook do fornecedor apontado e assinatura testada em sandbox.
6. Teste controlado (escola fictícia, referência sandbox, webhook replay).
7. `WHATSAPP_COBRANCA_ENABLED=true`; provider gate só depois do teste.

## Evidência local

- Unitários: gates fail-closed, router allowlist, formatação runtime,
  provider HTTP (contrato/idempotência/resposta inválida), HMAC/payload
  webhook, copy honesta, JSON 7.3/4.0 sem valores hardcoded.
- PostgreSQL real (pgserver): fixture
  `apps/web/tests/sql/whatsapp-cobranca-rpcs.sql` — identidade
  financeiro/partilhado/professor, charge runtime, sessão kind, claim/
  attach/replay, webhook errado/desconhecido/correcto/replay, expirada +
  pagamento tardio, dupla referência sem duplicar, pendente bloqueia;
  concorrência 8 claims → 1, 8 webhooks → 1 pago + 7 already_paid.
- Typecheck local limpo (stubs). Não provado: homologação Supabase,
  Cloudflare, Meta Flow publicado, fornecedor real, sessão real.


### Regressão HTTP sintética (27/12)

`node --test apps/web/tests/unit/whatsapp-http-routes.spec.mjs`: 10/10. As rotas reais, RSA/AES-GCM, HMAC e parsers correm com RPCs, Auth, Graph e fornecedor fictícios. O gate de emissão pode ficar desligado durante a reconciliação; o webhook exige o segredo e a RPC valida a referência. Sem acesso a redes, mensagens, contas ou pagamentos reais. Não substitui homologação da Meta nem do fornecedor financeiro.
