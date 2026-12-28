# Lembretes de notas — cron existente (28/12/2026)

**Candidato de revisão, não publicado.** Não criar outro Worker nem mudar o horário. O alvo já existe: `klasse-jobs-cron`, cron `0 6 * * *` (07:00 Luanda), binding secreto `OUTBOX_JOB_TOKEN`. O token não está neste repositório.

## Evidências

- Produção: Zinga, primeiro trimestre; prazo efectivo `2026-12-30T23:00:00Z` (fim do dia 30 em Luanda); alterado às 00:03 Luanda de 28/12.
- 27/12: 25 registos de despacho, 21 entregues (7 abertos), 4 suprimidos pelo provedor.
- 28/12, cerca de 12h13 Luanda: zero novos registos e zero eventos de digest do Zinga na fila.
- Worker existente tem cron activo, mas não tinha observabilidade configurada. A execução das 07h00 não está comprovada. O app tem amostragem de logs a 10%, pelo que ausência de evento não prova ausência de chamada.
- Versão publicada às 07h00: `4e4a70ae068edc574fdc874b8ebacc09fea3d9fb`. A chave da Direcção não incluía o prazo efectivo: três recibos do marco 3d do prazo anterior bloquearam a reavaliação.
- O mesmo não prova a causa para os professores: a RPC canónica recusou a execução fora do papel service_role, defesa preservada.

## Homologar antes de publicar

1. CI e testes unitários/rota; nenhum envio real durante os testes.
2. Rever o candidato `worker.mjs` + `wrangler.toml` contra o Worker actualmente publicado. O binding secreto deve continuar a ser gerido exclusivamente pelo Cloudflare; verificar o nome do Worker, cron e binding antes/depois; nunca exportar valores.
3. A configuração candidata ativa logs para 100% das invocações **só deste cron diário**. Nenhum Worker adicional. Não executar deploy automaticamente; aprovação explícita para produção.
4. Verificar registos de início, plano e conclusão; distinguir planeados, deduplicados, opt-outs, fila e falhas por escola. O cron lança erro sanitizado se o plano ou dreno falhar; mantém quatro lotes de outbox como o Worker existente. Os logs não contêm destinatários, corpo, segredo ou dados de alunos.
5. Antes de recuperar o envio do Zinga, obter o snapshot autenticado pelo papel autorizado; confirmar que o prazo actual é 30/12, que há pendências, que há consentimento, e reconciliar fila/recibos com Resend. A decisão de reprocessar deve ser separada da publicação. Não apagar chaves nem fazer envio manual em massa.

A correção da Direcção reaproveita a política de recibos dos professores: nova chave por prazo/marco; compatibilidade com chaves antigas; prova de prazo anterior ou janela anterior permite novo aviso, estado pendente ou prova insuficiente bloqueia. Diário/semanal conservam chave por dia. As notificações internas do portal não mudam neste PR.
