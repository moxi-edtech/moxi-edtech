# WhatsApp Flow — reset de senha KLASSE

Depende da PR #920 (sender Cloud API, fail-closed). Nada activo sem checklist completa.

## Desenho de segurança
1. Utilizador manda `senha` para o …9106. Webhook valida `X-Hub-Signature-256` (app secret).
2. Telefone resolve para **exactamente uma** conta em `profiles.telefone` **e** não aparece
   como `encarregado_telefone`/`telefone_responsavel` em `alunos`. Caso contrário, resposta
   genérica idêntica (sem enumerar contas) e nenhum Flow.
3. Flow (ecrãs CONFIRM→DONE) nunca recolhe senha. `flow_token` HMAC liga telefone+conta, 10 min.
4. Confirmação revalida unicidade, emite token aleatório (BD guarda só SHA-256), uso único,
   10 min, rate limits (resolve 5/h/telefone, issue 3/h/conta, consume-fail 10/h/IP).
5. Link vai por mensagem WhatsApp na janela de serviço; aviso por e-mail (template KLASSE).
6. Nova senha definida em `/redefinir-senha` (HTTPS KLASSE). Consumo atómico antes da troca;
   sessões revogadas (`auth.sessions`), audit log, e-mail de confirmação.

## Activação (ordem)
1. Merge #920 desligada; token System User permanente + Phone Number ID …9106 + pagamento Meta.
2. Gerar par RSA-2048; upload chave pública:
   `POST graph.facebook.com/v21.0/{PHONE_NUMBER_ID}/whatsapp_business_encryption`
   (`business_public_key`), token com `whatsapp_business_messaging`.
3. Criar Flow no WhatsApp Manager (…9106) com `klasse-reset-senha.flow.json`,
   endpoint `https://app.klasse.ao/api/whatsapp/flow`, publicar (ping tem de responder).
   Guardar Flow ID.
4. App Dashboard → WhatsApp → Configuration: callback
   `https://app.klasse.ao/api/whatsapp/webhook`, verify token inventado longo, subscrever `messages`.
5. Homologar e aplicar uma vez `supabase/ops/candidates/whatsapp_reset_flow_v1.sql`.
6. Secrets Cloudflare `klasse-app`: envs de `.env.example` (`WHATSAPP_RESET_ENABLED=false` primeiro),
   app secret da app 1718634129189519, signing secret ≥32 chars, chave privada PEM (nunca no repo/chat).
7. Teste controlado com número único de David; testar também número partilhado (recusa genérica)
   e link expirado/reutilizado. Só depois `WHATSAPP_RESET_ENABLED=true`.

## Custo
Respostas dentro da janela de serviço: primeiras 1.000/mês grátis por número, depois ~US$0.004.
Sem template de autenticação nesta fase (utilizador inicia a conversa).
