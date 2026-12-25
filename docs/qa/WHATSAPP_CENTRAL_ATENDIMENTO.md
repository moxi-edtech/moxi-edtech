# WhatsApp — Central de Atendimento KLASSE (número institucional …9106)

Empilhada na PR #923 (reset) → #920 (sender Cloud API). **Draft e desligada
por defeito, por serviço.** Sem merge, sem SQL aplicado, sem Flow publicado,
sem mensagens reais nesta PR.

Canal **institucional apenas**: recuperar acesso, suporte técnico, formação e
onboarding, planos e subscrições, solicitar demonstração, falar com a nossa
equipa. Não é portal escolar: sem operações da escola, sem dados de outra
escola, sem IA generativa, determinístico. Quem precisa de tratar de assuntos
da própria escola continua a falar com a secretaria/direcção da escola.

## Arquitectura (reutilizar, não duplicar)

| Peça | Onde | Reuso |
|---|---|---|
| Entrada | `api/whatsapp/webhook` (único) | assinatura + Phone Number ID + dedupe `klasse_whatsapp_claim_message_v1` da #923; «senha» → reset inalterado; palavra de entrada («ajuda», «atendimento», «menu», «central», saudações) → Flow Central; `nfm_reply` registado sem resposta (anti-loop); texto livre → orientação no máximo 1/h/telefone |
| Endpoint Flow | `api/whatsapp/flow` (único) | cripto RSA-OAEP/AES-GCM da #923; despacho por `data_api_version`: **3.0 = reset (#923 intacto), 4.0 = Central**; ping responde `active` mesmo com gates desligados (segredos/RSA configurados), gate fechado recusa acções, nunca a saúde |
| Router | `lib/server/whatsapp-central.ts` | allowlist de serviços/ecrãs/versão, contratos versionados, validação de formulários, copy honesta, planos formatados de dados runtime |
| Handler | `lib/server/whatsapp-central-flow.ts` | gates por serviço, sessão opaca, escrita via RPC, referência só após persistência, aviso interno pelo mailer SSOT (`lib/mailer.ts`, template branded) |
| Store | `lib/server/whatsapp-central-store.ts` | `service_role` confinado a RPCs SECURITY DEFINER da feature |
| Identidade | RPC `klasse_central_identity_v1` + sessão | telefone verificado/elegibilidade da #923 (`klasse_verified_phones`, `klasse_whatsapp_reset_eligible`); sem verificação, pedido nasce sem conta/escola — nunca inferir escola pelo texto |
| Flow JSON | `lib/whatsapp/klasse-central.flow.json` | **7.3 + data_api_version 4.0**, HOME «Como podemos ajudar?» → SUPORTE/PLANOS/DEMO/FORMACAO/HUMANO → DONE; sem preços hardcoded, sem campo de senha |
| SQL candidato | `supabase/ops/candidates/whatsapp_central_v1.sql` | não aplicado; depende do candidato #923 |

Gates env fail-closed: `WHATSAPP_CENTRAL_ENABLED` (master) **e** um
`WHATSAPP_CENTRAL_<SERVICO>_ENABLED` por serviço + Flow ID + segredos
partilhados + Cloud API (#920) pronta. Master ligado não liga serviços.

Sessão Central: `flow_token` opaco (BD só hash), telefone ligado no servidor,
30 min, máximo 20 exchanges (anti-loop). Idempotência de escrita =
hash(flow_token:serviço): replay devolve a mesma referência, nunca duplica.
Rate limits atómicos nos contadores da #923 (entrada 5/h, ticket/demo/
formação/handoff 3/h, hint 1/h, identidade 10/h, por telefone).

## Serviços

- **Recuperar acesso** — encaminha para a jornada existente da #923
  (resolver verificado → Flow de confirmação → link). Senha nunca entra em
  Flow nenhum. Resposta genérica idêntica (anti-enumeração).
- **Suporte técnico** — categorias fechadas (não consigo entrar, erro na
  plataforma, dificuldade com funcionalidade, desempenho, outro), campos
  mínimos (nome, escola, descrição), nunca pedir credenciais nem dados de
  alunos. Tabela nova `klasse_central_tickets` modelada em
  `partner_support_tickets` (estados/SLA via `partner_support_sla_interval`,
  gravidade média), mas para a escola directa: sem `afiliado_id`, com
  `responsavel_user_id → crm_internal_members` e RPC de atribuição que só
  aceita área `suporte` activa. Referência `KLS-000001` só após persistir.
  UI interna de fila/atribuição é trabalho seguinte (contrato pronto).
- **Planos e subscrições** — lidos em runtime de `app_plan_limits` (SSOT)
  via RPC (nome, mensalidade, limite de alunos, dias de teste; preço 0 =
  «sob consulta»). Sem dados válidos → copy genérica sem preços. Promo/
  desconto não expostos até decisão comercial. Sem dados privados de
  facturação de nenhuma escola.
- **Solicitar demonstração** — intake para `marketing_leads` (origem
  `whatsapp_central`) + `crm_leads` em etapa `apresentacao`, dedupe por
  telefone + lead aberto (advisory lock; segundo pedido devolve «já existe
  pedido em curso»). Sem entidade de agendamento: data só após contacto
  comercial, e a copy diz isso.
- **Formação e onboarding** — pedido persistido (`FOR-000001`) com tipo
  (primeiros passos, secretaria, pedagógico, financeiro, direcção, outro),
  participantes e horário preferido. Nenhuma data confirmada automaticamente.
  (Hoje formação = etapa `treinamento` do onboarding; pedido de escola activa
  não tinha destino — esta tabela é esse destino, ligável à etapa depois.)
- **Falar com a nossa equipa** — pedido de contacto humano persistido com
  contexto (`HUM-000001`), um aberto por telefone (anti-loop), copy honesta:
  «responde assim que estiver disponível — não é uma conversa imediata».
  **Não existe inbox humano na Cloud API hoje**; até existir fila/atribuição/
  resposta dentro da janela de 24h (e templates fora dela), isto é um pedido
  registado + aviso interno por e-mail, não uma conversa.

## Conflito WAHA (decisão pendente, não ligado)

Existe um agente de vendas WhatsApp WAHA + IA (`services/whatsapp-sales-agent`,
dry-run por defeito) que hoje atende comercialmente fora do CRM. A Central é
determinística e sem IA por decisão de produto; **o agente não foi ligado a
nada disto**. Antes de activar: confirmar se a sessão WAHA comercial é o
próprio …9106 (um número não pode estar em WAHA e Cloud API sem modo
coexistência/migração), decidir o destino do agente (desligar, manter noutro
número, ou handoff desenhado), e quem responde ao inbox humano. Sem essa
decisão, activar a Central no …9106 pode duplicar atendimento ou partir o
canal comercial actual.

## Versões Meta

- Flow JSON **7.3** + Data API **4.0** na Central; reset fica 7.2/3.0 no
  mesmo endpoint. 4.0 reforça verificação do endpoint pela plataforma e
  permite `flow_token_signature` opcional — avaliar na homologação se se
  verifica antes de confiar no `flow_token` (hoje: assinatura do pedido +
  envelope + sessão opaca no servidor). Confirmar em developers.facebook.com
  antes de publicar (docs Meta mudaram em 2026).
- Graph API: a #920 usa **v21.0, removida a 21 Jan 2027**. A Central usa a
  constante `CENTRAL_GRAPH_API_VERSION = "v25.0"` e não herda o default da
  #920. **Antes de activar qualquer canal**: subir `WHATSAPP_CLOUD_API_VERSION`
  na #920 para versão corrente e retestar payloads/erros (statuses, erros de
  template mudaram em versões intermédias). Não editar a branch da #920 a
  partir daqui.

## Segurança, falhas, retenção

- Assinatura Meta inválida → 401/432; envelope inválido → 421; Phone Number
  ID diferente → ignorado; replay/duplicados → dedupe atómico + idempotência
  de escrita; concorrência provada (abaixo).
- Meta/Supabase indisponível ou timeout (envio 5 s) → copy genérica sem
  referência falsa; referência só existe depois de escrita confirmada.
- Logs estruturados `{evt:"wa_central",event,service,outcome,ref}` — nunca
  telefone, nome, e-mail, descrição, token ou segredo. Audit BD com hash de
  telefone.
- RLS sem policies + revoke a anon/authenticated em todas as tabelas novas;
  RPCs SECURITY DEFINER `search_path=''`, execute só `service_role`.
- Retenção (`klasse_central_retention_v1`, sem cron novo): sessões 7 dias,
  audit 180 dias, handoffs resolvidos 1 ano, formação concluída 2 anos,
  intake demo 2 anos. Tickets nunca apagados automaticamente.

## Evidência (executado, não regex)

- PostgreSQL local real (pgserver): stub auth/profiles/alunos/CRM/catálogo →
  candidato #923 → candidato Central → `tests/sql/whatsapp-central-rpcs.sql`
  **FIXTURE_OK**: identidade verificada/não verificada, sessão+anti-loop 20,
  hint 1/h, ticket+replay idempotente+SLA+categoria inválida recusada,
  atribuição só área suporte, planos SSOT, demo cria marketing+crm e dedupe
  telefone+lead aberto, formação+replay, handoff um aberto por telefone,
  retenção.
- Concorrência real (threads): 8 tickets mesma chave → **1 criado**;
  8 handoffs mesmo telefone → **1 criado**.
- Unitários TS 9/9: gates master/serviço, entrada vs reset, router allowlist
  versionado, validação, planos runtime/fallback, idempotência, copy honesta,
  Flow JSON estrutural + guardas (sem senha, sem preços, sem operações
  escolares), Graph corrente. Typecheck local limpo (stubs só de
  mailer/supabase/next).
- **Não provado**: homologação Supabase real (colunas `marketing_leads.
  metadata_json`, trigger de audit do `crm_leads`, EXPLAIN), runtime
  Cloudflare (node:crypto), Flow publicado (validação Meta do JSON 7.3),
  sessão real, entrega de mensagens/e-mail.

## Activação (ordem, só com ordem expressa)

1. Decisões David: destino do agente WAHA + coexistência do …9106; inbox
   humano (quem responde, janela 24h/templates, opt-out); o que do catálogo
   se mostra (promo/desconto); SLA da Central (reusa o do parceiro?);
   e-mail interno de aviso (`WHATSAPP_CENTRAL_NOTIFY_EMAIL`).
2. Enrolamento de telefone verificado (bloqueio herdado da #923) — sem ele,
   recuperar acesso e ligação conta/escola ficam vazios por desenho.
3. Merge #920 desligada com Graph API subida de v21.0 e retestada; token
   System User permanente + Phone Number ID do …9106 + método de pagamento.
4. Par RSA-2048; upload da chave pública; criar/publicar Flows (reset 3.0 e
   Central 7.3/4.0) com endpoint `https://app.klasse.ao/api/whatsapp/flow`;
   guardar Flow IDs. Publicar só com ping saudável.
5. Callback webhook + verify token; subscrever `messages`.
6. Homologar SQL (ordem: #923 → Central) em ambiente de homologação, aplicar
   uma vez com ordem expressa.
7. Secrets Cloudflare com todos os gates `false`; ligar serviço a serviço em
   teste controlado (números fictícios: verificado, não verificado, replay,
   duplicado, gate off por serviço); só depois abrir ao público.

## E08 — plano de homologação

1. **BD**: aplicar candidatos em homologação; correr fixture SQL; EXPLAIN dos
   índices novos; confirmar colunas reais de `marketing_leads`/`crm_leads` e
   trigger de audit; provar RLS (anon/authenticated sem acesso).
2. **Endpoint**: ping com gates off (saudável) e on; assinatura inválida
   432; envelope inválido 421; payload 3.0 continua reset; 4.0 Central;
   versão desconhecida recusada sem escrita.
3. **Webhook**: Phone Number ID errado ignorado; replay do mesmo message ID
   sem segundo efeito; `nfm_reply` sem resposta; texto livre hint 1/h.
4. **Serviços** (contas fictícias): cada gate off → indisponível sem escrita;
   suporte cria ticket+referência e replay não duplica; planos batem com
   `app_plan_limits` e fallback sem catálogo; demo dedupe; formação sem data
   prometida; handoff um aberto e copy sem imediato; recuperar acesso só
   verificado e genérico para os outros.
5. **Falhas**: Supabase fora → copy genérica sem referência; Meta fora →
   sem crash nem escrita órfã; timeout de envio.
6. **Operação**: aviso interno recebido; atribuição a membro suporte;
   retenção executada; logs sem PII (inspeccionar).
7. **WAHA/humano**: decisão registada e canal testado ponta a ponta antes de
   anunciar «falar com a nossa equipa» ao público.

## Bloqueios e donos

- **David/Meta**: token System User, Phone Number ID …9106, pagamento, RSA +
  upload, publicar Flows, webhook/verify token, secrets com gates `false`.
- **David (produto)**: agente WAHA vs Central + coexistência do número;
  inbox humano (equipa, SLA, janela/templates); catálogo mostrável; SLA
  Central; enrolamento de telefone verificado; UI interna de tickets/handoffs.
- **Engenharia**: bump Graph v21.0 na #920 + reteste; homologação SQL/
  Cloudflare/Flow publicado; `flow_token_signature` (Data API 4.0) avaliar.
