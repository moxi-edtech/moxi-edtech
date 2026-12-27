# WhatsApp Flow — reset de senha KLASSE

Depende da PR #920 (sender Cloud API, fail-closed). **Draft e desligado.**
Nada activo sem checklist completa e ordem expressa. Review David E01–E06
(2026-12-24) implementada nesta PR; evidência abaixo.

## Desenho
1. Utilizador manda `senha` para o …9106. Webhook valida assinatura Meta,
   Phone Number ID exacto e deduplica por message ID.
2. Só resolve conta com **telefone verificado** (`klasse_verified_phones`
   ou `auth.users.phone_confirmed_at`), elegível (sem deleted/ban, e-mail
   confirmado, vínculo institucional, **não privilegiada**: super/global
   admin, admin, admin_escola, admin_financeiro, staff_admin fora nesta
   fase), número não partilhado (outro perfil ou contacto de encarregado
   em `alunos`). Caso contrário resposta genérica idêntica.
3. Flow CONFIRM→DONE nunca recolhe senha. `flow_token` **opaco** (sem PII,
   BD só hash, uso único atómico, 10 min).
4. Confirmação revalida elegibilidade, serializa emissão por conta
   (advisory lock + índice parcial: um token activo), rate limits atómicos
   (resolve 5/h/telefone, issue 3/h/conta, consume-fail 10/h/IP).
5. Link com token no **fragmento** (`/redefinir-senha#t=…`, 10 min, uso
   único, BD só hash) por WhatsApp + aviso e-mail. Headers
   `Cache-Control: no-store`, `Referrer-Policy: no-referrer`; origem
   exacta `https://app.klasse.ao`; IP só `cf-connecting-ip`.
6. Consumo = claim atómico + revalidação (suspensa/número alterado/
   privilegiada após emissão recusa e queima). Estados
   `issued→claimed→completed|failed`: falha na troca queima o token e a
   senha antiga fica intacta; pede-se novo link. Sem meio-reset.
7. Troca via Auth Admin suportado `updateUserById`: muda a senha e apaga
   `auth.sessions` + refresh tokens na mesma transacção GoTrue.
   **Access JWT já emitido não é revogável** — vive até `exp` (default 1h);
   `getUser()` falha porque a sessão deixou de existir. Não prometer
   revogação imediata do access token.

## Dependência exacta E01 (bloqueia activação útil)
Não existe mecanismo de telefone verificado no KLASSE hoje (auditoria
2026-12-24: 0 ocorrências). Esta PR cria a fonte canónica
`klasse_verified_phones`, mas **o enrolamento não está construído**:
utilizador com sessão iniciada confirma posse do número por código
WhatsApp (ou admin confirma presencialmente) e só então grava a linha.
Sem enrolamento, ninguém é elegível — fail-closed por desenho.
Dono: David/produto (UX de enrolamento) antes de activar.

## Evidência E06 (executado, não regex)
- PostgreSQL local real (pgserver): stub auth/profiles/alunos → candidato
  aplicado → `apps/web/tests/sql/whatsapp-reset-rpcs.sql` **FIXTURE_OK**:
  não verificado/partilhado/privilegiada recusados, elegível aceite,
  dedupe+replay, nonce Flow uso único, suspensa após emissão recusada,
  número alterado recusado, claim duplo recusado, falha parcial fecha
  `failed`, um activo por conta (superseded não consome), rate limit,
  retenção.
- Concorrência real (threads, ligações separadas): 8 claims simultâneos
  do mesmo token → **1 vencedor**; 20 hits rate limit 5 → **5 passam**.
- EXPLAIN ANALYZE local (20k perfis fictícios): `Index Scan using
  idx_profiles_telefone_norm`, 0.022 ms. Índices telefónicos não existiam;
  candidato cria-os (aplicar fora de janela de escrita ou CONCURRENTLY).
- Unitários TS 7/7 locais (fail-closed/origem, opaco sem PII, fragmento,
  IP confiável, assinatura, envelope cripto, Flow sem senha).
- **Não provado**: homologação Supabase (conector 401 nesta sessão —
  EXPLAIN e RPCs lá pendentes, dono David reconectar), runtime Cloudflare
  (node:crypto RSA-OAEP/AES-GCM tem de ser provado no Worker; se
  incompatível, migrar para WebCrypto), Flow publicado com contas
  fictícias (exige token/Flow ID — activação), sessões reais pré-reset
  (evidência GoTrue acima; provar em homologação com conta fictícia).

## Retenção (E05)
Tokens/sessões Flow/dedupe 7 dias, contadores 2 dias, audit 180 dias via
`klasse_whatsapp_reset_retention_v1()`. Sem Worker/cron/serviço novo:
chamar de job existente ou manual até haver necessidade comprovada.

## Activação (ordem, só com ordem expressa)
1. Enrolamento de telefone verificado construído e povoado.
2. Merge #920 desligada; token System User + Phone Number ID + pagamento.
3. Par RSA-2048; upload chave pública `whatsapp_business_encryption`.
4. Criar/publicar Flow no WhatsApp Manager, endpoint
   `https://app.klasse.ao/api/whatsapp/flow`; guardar Flow ID.
5. Callback webhook + verify token; subscrever `messages`.
6. Homologar (RPCs + EXPLAIN + sessões fictícias + cripto Worker) e
   aplicar SQL uma vez.
7. Secrets Cloudflare com `WHATSAPP_RESET_ENABLED=false`; teste controlado
   (verificado, partilhado, privilegiada, expirado, replay); só depois
   `ENABLED=true`.

## Custo
Janela de serviço: primeiras 1.000 respostas/mês grátis por número,
depois ~US$0.004. Sem template de autenticação (utilizador inicia).

## Reconciliação #920 (27/12)

Base passou a Graph v25.0 fixada; sem opt-in/segredos válidos nenhum envio. #918 preservada. A origem de reset continua estritamente produção até incluir contrato de homologação: não usar a conta/telefone reais para provar o reset. Falta provar o enrolamento canónico (telefone verificado) e o isolamento, antes de activar qualquer serviço.
