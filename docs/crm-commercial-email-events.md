# E-mails comerciais transaccionais (novo pedido)
## Contrato
A confirmação é enviada somente a quem pediu demonstração ou diagnóstico por formulário canónico. A equipa recebe a indicação de novo pedido; não altera responsável, etapa ou próxima acção do CRM. Sem remessa a registos manuais/importados, campanhas, pedidos antigos, propostas automáticas ou lembretes externos. A confirmação não promete atendimento imediato. A fila anterior é reutilizada; nenhuma escola ou onboarding fictício.

- SQL candidato crm_commercial_email_events_v1: hash exacto de predecessor 67e040bbd7731f8eda070ce90eb7ebf7 confirmado por leitura na produção e homologação em 28/12/2026. Verifica ACL; altera exclusivamente a fila de CRM e acrescenta um evento na ramificação de criação nova do escritor canónico. Não volta a correr a qualificação nem backfill.
- Dois destinatários lógicos por novo pedido, uma chave por pedido/lado, sem dados pessoais na fila. A confirmação do contacto usa hash do endereço original; arquivado, perdido, endereço alterado ou pedido sem origem canónica não envia.
- Histórico na ficha comercial > Histórico > Notificações por e-mail. Estado aceite pelo serviço não equivale a entrega no destinatário.
- Gate no banco desligado por padrão e flag CRM_COMMERCIAL_EMAIL_ENABLED explícita. Runtime #963 obrigatório, com corte real e sem replay, `CRM_EMAIL_PRODUCTION_DB_URL` configurado independentemente só no Worker de produção e origem pública canónica de produção verificada. O código não contém o endereço da base de produção. Nenhum deploy activa o serviço sozinho.

## Homologação
1. Validar CI do código e PG17 descartável. Em homologação autorizada, aplicar **somente** a migração original de notificações (ausente em 28/12, verificar dependências) e candidato incremental; não activar envio real nem usar credenciais de produção. Testar gate desligado, gate ligado em fixture/rollback, novo pedido e retry/conflito, dois lotes, leitura admin e recusa de outros perfis, conteúdo com destinatários fictícios, sem alterações aos registos anteriores.
2. Reconciliar #963 e esta PR com main, testar novamente. Produção deve ter compatibilidade do consumidor com a nova forma de fila **antes** de permitir criação de eventos. Aplicar candidato com gate desligado após aprovação.
3. Confirmar configuração/execução do cron existente e aprovação do texto e caixa institucional. Confirmar contagens pré-activação, flag comercial e runtime correctas; autorização específica para ligar gate no banco (UPDATE singleton enabled=true). Não activar gate por deploy. Nenhum envio de teste a lead real.
4. Verificar primeiro novo pedido real apenas após activação aprovada: dois intents, aceite pelo fornecedor ou motivo de falha. Monitorizar quotas, sem novo Worker, sem replay.

## Pausa e reversão
Desligar imediatamente CRM_COMMERCIAL_EMAIL_ENABLED e gate no banco (enabled=false). Gate bloqueia novas notificações, flag impede novas chamadas de envio dos lotes comerciais; desligar runtime para parar toda a fila. Não apagar histórico, não republicar emails. Reverter código só depois de confirmar que consumidor antigo não pode reclamar lotes comerciais. SQL reversão do escritor pode ser feita com a definição exacta anterior, sem retirar coluna/tabela que guarda os eventos nem reactivar consumidores antigos.
