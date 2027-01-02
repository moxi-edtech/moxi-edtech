# Handoff — WhatsApp Business por escola, para o Muse

**Actualização:** 2027-01-02, 11:35 UTC · **Base:** `main` em `2e92b3e13` (#1062)

O código está em produção. **Falta o primeiro envio real.** Nenhuma escola tem um transporte activo e não há mensagens por enviar na fila. O guião do teste está em [`WHATSAPP_ESCOLAR_TRANSPORTE.md`](WHATSAPP_ESCOLAR_TRANSPORTE.md); este documento diz onde a frente ficou e o que falta.

Confirmar o estado real antes de agir: este documento envelhece. Não autoriza nada.

## O que já está em produção

| PR | O que trouxe |
|---|---|
| #1049, #1050 | Cada escola envia por WAHA ou WhatsApp Business, com a sua própria conta. O SQL está aplicado. |
| #1053 | SMS por modem da escola ou fornecedor externo. O fornecedor externo está desligado: faltam `KLASSE_SMS_PROVIDER_KEY_V1`, `KLASSE_SMS_PROVIDER_ENABLED` e uma conta Twilio. |
| #1062 | O ciclo de cinco minutos acorda a fila de WhatsApp; a ligação exige o número `CONNECTED`; «Testar ligação» diz o que falta. Sem migrações. |

## O que falta, por ordem

| # | Passo | Quem | Estado |
|---|---|---|---|
| 1 | Registar no Inngest as 10 tarefas de produção | Muse | **Pedido ao dono, sem resposta** |
| 2 | Aprovar na Meta o modelo `school_general_notice` (texto no guião) | Dono | Por confirmar |
| 3 | Definir `SCHOOL_WHATSAPP_META_WEBHOOK_VERIFY_TOKEN` e `WHATSAPP_CLOUD_PHONE_NUMBER_ID` na `klasse-app` | Muse | **Precisa de autorização** |
| 4 | Criar o aluno fictício na escola de testes, com o telemóvel de quem testa como contacto do encarregado | Muse | **Precisa de autorização** e do telemóvel |
| 5 | Guardar os dados da Meta no Super Admin e testar a ligação | Dono | Espera 2 e 3 |
| 6 | Configurar o webhook na Meta e subscrever `messages` | Dono | Espera 3 |
| 7 | Activar só a escola de testes, enviar e confirmar | Dono e Muse | **Activação e envio precisam de autorização** |
| 8 | Desactivar a escola de testes | Dono | — |

### Passo 1: registo no Inngest

O envio de WhatsApp é uma função nova (`whatsapp-outbox`), chamada por evento. A aplicação publicada já expõe 10 funções em `/api/inngest`, mas não encontrámos na publicação nenhum passo que as registe no Inngest. Sem registo, o evento não encontra a função e as mensagens podem ficar na fila.

- Confirmar primeiro no painel do Inngest se `whatsapp-outbox` e `klasse-sms-provider` já lá estão.
- Se não estiverem, e com autorização, sincronizar a aplicação a partir do painel ou com um `PUT` a `https://app.klasse.ao/api/inngest`. Não foi executado.
- O registo envia a lista completa das 10 funções, não só a nova.

### Chaves

A chave e o segredo da Meta entram só pelo ecrã do Super Admin. Nunca em conversa, commit, PR ou registo.

## Onde está o código

| Peça | Ficheiro |
|---|---|
| Executor único da fila | `apps/web/src/lib/server/communication-outbox.ts` |
| Consulta prévia e função do ciclo | `apps/web/src/lib/server/whatsapp-outbox-probe.ts`, `apps/web/src/inngest/functions/whatsapp-outbox.ts` |
| Ciclo de cinco minutos | `apps/web/src/inngest/functions/push-notifications.ts` |
| Chamadas à Meta | `apps/web/src/lib/server/school-whatsapp-meta.ts` |
| Escolha do transporte, consentimento e quotas | `apps/web/src/lib/server/school-whatsapp-transport.ts` |
| Webhook | `apps/web/src/app/api/jobs/whatsapp-meta-webhook/route.ts` |
| SQL e reversão | `supabase/ops/candidates/school_whatsapp_transport_v1.sql`, `…_rollback.sql` |

## Não fazer

- Chamar `/api/jobs/outbox` sem `topic` para «testar»: também processa outras filas com pendentes antigos. Em `outbox_notificacoes` havia 35 mensagens de WhatsApp e 8 e-mails por enviar. O ciclo novo não toca nessa fila.
- Reenviar um envio **por confirmar**, ou trocá-lo para WAHA: pode duplicar a mensagem.
- Usar o número institucional do KLASSE como número da escola.
- Criar outro agendamento ou um segundo executor da fila.

## Falhas conhecidas

1. **Botão «Fila» com modelo escolhido:** envia `variables: {}` (`createMessage` em `admin/comunicacao/whatsapp/page.tsx`) e a Meta recusa com `META_TEMPLATE_PARAMS_MISSING`. Preencher no servidor, como faz a rota `bulk`. Até lá, usar «Comunicado».
2. **Texto do ecrã:** a página de comunicação ainda fala de «WAHA», mesmo com WhatsApp Business.
3. **Estado que chega cedo demais:** se a Meta confirmar antes de o envio ficar gravado, esse estado não volta a ser aplicado. Os seguintes, entregue e lido, entram.
4. **Modelos que acabam numa variável:** a Meta recusa-os. O texto na Meta pode ter um fecho; contam o nome e a ordem das variáveis.
5. **Guião desactualizado num ponto:** a secção «Instalação» de `WHATSAPP_ESCOLAR_TRANSPORTE.md` ainda trata o SQL como candidato. Já está aplicado em produção.

## O que foi testado

- Testes unitários, TypeScript e os testes do GitHub do #1062 passaram. A publicação terminou e o site responde.
- O webhook publicado recusa um código errado (403) e um pedido sem assinatura (400).
- As respostas da Meta foram simuladas. **Não houve ligação, envio nem webhook com conta real.**

## Trabalho vizinho

Há rascunhos de WhatsApp mais antigos abertos (#920, #923, #924, #931, #934 a #937, #942, #944), sobretudo da conta institucional. Não foram revistos contra a fila actual: comparar antes de aproveitar código.

O módulo fiscal tem handoff próprio: [`FISCAL_MODULE_HANDOFF_CODEX_DOT.md`](FISCAL_MODULE_HANDOFF_CODEX_DOT.md).
