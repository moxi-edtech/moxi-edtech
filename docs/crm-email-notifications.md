# CRM — notificações por e-mail
## Âmbito
Mensagens (escola e KLASSE), submissões e pedidos de correcção de informações,
documentos submetidos, validados e devolvidos para correcção. A proposta comercial
e provisionamento não fazem parte desta primeira entrega.

## Reutilização
- Resend via `sendMail`, template `KlasseLifecycleReminderEmail`,
  `buildOutboxTransition` e o agendamento Inngest já existentes.
- A fila multi-tenant existente exige escola_id; pedidos CRM anteriores ao
  provisionamento não podem usar um identificador fictício. A nova fila associa
  exclusivamente o pedido de implementação e o destinatário lógico.
- Triggers transaccionais, sem backfill. Coalescência por pedido e lado enquanto
  pendente, atraso mínimo de dois minutos, cron a cada quinze minutos, máximo dez
  por execução. Sem Realtime nem novas dependências.
- Claims exclusivos, lease dez minutos, comparação do lock ao persistir,
  cinco tentativas, limite de vinte horas (dentro da janela de idempotência do
  Resend). A chave é estável por lote. Hash do destinatário impede retry para
  um endereço entretanto alterado. Não há reenvio manual de lotes expirados.
- `sent` = aceite pelo Resend, não confirmação de entrega. Sem webhook de
  entrega nesta fase. Histórico de 20 lotes na ficha CRM, aba Mensagens.
- E-mail da escola vem de onboarding_requests.escola_email, nunca do rascunho
  submetido. Sem corpo de mensagem, anexos, nome da escola, tracking token,
  capacidade de acesso ou credenciais. Escola usa o link anteriormente enviado;
  equipa interna tem CTA para a implementação autenticada.
- Leitura de e-mail não modifica recibos de leitura do portal.

## Activação
1. Aprovar CI e verificar migração 20280125000300 (já instalada em produção em 28/12/2026; não reaplicar). Homologação necessita apenas do incremento isolado, com autorização e dependências verificadas.
2. Publicar o código e sincronizar a função Inngest existente.
3. Confirmar a caixa institucional interna e configurar
   `CRM_NOTIFICATIONS_EMAIL` (endereço único @klasse.ao).
4. Confirmar Resend já configurado. No Worker existente `klasse-app`, após autorização explícita, definir `CRM_EMAIL_RUNTIME=cloudflare-production`, `CRM_EMAIL_ACTIVATED_AT` (UTC em ISO com milissegundos, momento real da activação) e manter `CRM_EMAIL_NOTIFICATIONS_ENABLED=true`. O novo marcador **não é** introduzido pelo deploy. Configurar INDEPENDENTEMENTE `CRM_EMAIL_PRODUCTION_DB_URL` como a URL verificada da base de produção, somente no Worker de produção, nunca no build ou em homologação. O envio exige correspondência exacta com o URL efectivo do cliente Supabase (e com o URL público se presente), `NEXT_PUBLIC_APP_URL=https://app.klasse.ao`, e recusa Vercel ou configuração de homologação. Nenhum identificador da base de produção é incorporado ao binário. Antes de activar, verificar que não existem lotes pendentes antigos que poderiam coalescer com um evento novo; se houver, parar. Eventos anteriores ao corte são ignorados e não enviados. Não adicionar outro Worker nem mudar o agendamento. Confirmar execução efectiva do consumidor Inngest existente, não apenas que GET responde.
5. Homologar primeiro com pedido e e-mail de teste autorizados; conferir
   recebimento, histórico, não duplicação, falha transitória e reenvio.
   Não usar dados de escolas reais no teste sem autorização.
6. Monitorizar backlog, estados failed/dead e quotas existentes; confirmar a chamada cron a cada 15 minutos e a aceitação do provedor. Desactivar
   flag interrompe novos envios. A fila continua registando eventos;
   lotes com mais de 20h expiram quando o worker voltar a executar.

A integração com o fornecedor e a entrega na caixa real exigem homologação
após configuração. Não criar nova conta, credencial ou subscrição.

### Reconciliação com main

O hook de segurança valida a ponta de main anunciada pelo próprio destino do push antes de excluir histórico comum já publicado. O diff da resolução do merge continua a ser inspeccionado, sem alterar regex nem allowlists. Se a verificação remota falhar, permanece a varredura original. Testes de segredos sintéticos novos e de resoluções de merge são obrigatórios no CI.

## Escopo comercial seguinte

Pedidos de demonstração/diagnóstico, propostas, lembretes comerciais e notificação de novo lead não pertencem à fila actual, que exige onboarding recíproco. Adicionar eventos explícitos ao escritor canónico do CRM numa entrega separada; não enviar a contactos antigos por backfill, nem transformar alterações de fase em campanhas automáticas. Definir destinatário, texto, evento, idempotência e supressão antes de activar; não disparar para um lead manual/importado apenas por ter sido criado.
