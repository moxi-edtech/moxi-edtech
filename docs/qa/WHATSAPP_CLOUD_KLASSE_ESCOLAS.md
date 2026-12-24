# WhatsApp Cloud API — KLASSE → escolas

Canal oficial do número KLASSE terminado em **9106** (WABA
`1447225556970135`, app Meta `1718634129189519`). Distinto do WAHA
(escola → encarregados, número da escola): não partilham fila nem sender.

## Estado

- Código: sender `apps/web/src/lib/server/whatsapp-cloud.ts`, handler no
  outbox canónico, tópico `saas_billing_whatsapp` **só** via
  `POST /api/jobs/outbox?topic=saas_billing_whatsapp` (allowlist fechada;
  nunca no run completo, para a fila WhatsApp antiga nunca disparar).
- SQL candidato **não aplicado**:
  `supabase/ops/patches/saas_billing_whatsapp_cloud.sql` (queue no mesmo
  gatilho do `saas_billing_email`, contexto autoritativo, destinatário
  financeiro-primeiro com `profiles.telefone`, dispatch congelado sem
  reenvio automático — Meta não tem chave de idempotência).
- Envio **desligado por defeito** (fail-closed): sem as três variáveis
  abaixo, o ramo responde 503 sem reclamar eventos e nenhum fetch é feito.

## Templates (Meta, pt_PT, criados 2026-12-24)

| Template | Categoria | Custo Angola | Ligado a |
|---|---|---|---|
| `classe_boas_vindas` | Marketing (forçado) | ~US$0.0225 | sender pronto; gatilho de activação por ligar |
| `klasse_mensalidade_vencer` | Utility | ~US$0.004 | charge marcos 7/3/0 |
| `klasse_mensalidade_atraso` | Utility | ~US$0.004 | charge marcos -1/-7 |
| `klasse_pagamento_confirmado` | Utility | ~US$0.004 | confirmed |
| `klasse_novidade` | Marketing (forçado) | ~US$0.0225 | sender pronto; envio manual/campanha |
| `klasse_suporte` | Utility | ~US$0.004 | sender pronto; suporte manual |

Renovação e comprovativo rejeitado não têm template: ficam só e-mail.
Marcos agrupados como o e-mail (7/3/0/-1/-7), nunca por evento.

## O que David tem de criar na Meta (uma vez)

1. **Token permanente de System User**: Business Settings → Users →
   System Users → Add (nome `klasse-whatsapp`, Admin) → Add Assets:
   app KLASSE + conta WhatsApp do …9106 com controlo total → Generate
   Token → app KLASSE → permissões `whatsapp_business_messaging` +
   `whatsapp_business_management` → expiração **Never**. Guardar só no
   gestor de segredos; nunca no chat/repo.
2. **Phone Number ID do …9106**: WhatsApp Manager → conta do …9106 →
   Phone numbers → ID do número (ou App Dashboard → WhatsApp → API
   Setup, seleccionando a conta certa). Não confundir com o WABA ID
   `1447225556970135` nem com o número de teste.
3. **Método de pagamento** na conta WhatsApp (Meta cobra por mensagem
   entregue; utility ~US$0.004, marketing ~US$0.0225 em Angola).

## Variáveis Cloudflare (worker `klasse-app`, secrets)

```
WHATSAPP_CLOUD_ENABLED=false   # true só na activação ordenada
WHATSAPP_CLOUD_TOKEN=<token System User>
WHATSAPP_CLOUD_PHONE_NUMBER_ID=<id do …9106>
WHATSAPP_CLOUD_API_VERSION=v21.0
```

## Activação (ordem, cada passo com ordem expressa)

1. Merge desta PR + deploy (sem env = continua desligado).
2. Aplicar o SQL candidato uma vez (homologação primeiro) + read-back.
3. Confirmar templates Utility activos na Meta.
4. Secrets na Cloudflare com `ENABLED=false`; teste controlado para
   número de David via tópico, com 1 evento fixture.
5. `ENABLED=true` + agendar chamada diária ao tópico (worker cron
   existente, junto ao digest) — volume: ≤1 mensagem/escola/marco.
