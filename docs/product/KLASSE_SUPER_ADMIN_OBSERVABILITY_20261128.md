# Super Admin — observabilidade sem fontes redundantes

## Decisão
O Command Center é uma camada de leitura sobre os motores existentes. Não criar uma tabela genérica de logs, polling global, nem Realtime.

| Indicador | Fonte canónica existente | Limite / próxima etapa |
|---|---|---|
| Falhas de processamento | outbox_events + get_outbox_status_summary | Implementado: failed/dead, detalhe paginado, sem payload |
| Saúde e jobs | admin_get_system_health, admin_get_escola_health_metrics, get_recent_cron_runs, /api/super-admin/infra/usage | Reutilizar, sem confundir cron histórico com incidente activo |
| Operações bloqueadas | servico_pedidos.reason_code, fila de reconciliação de rematrícula, dependencias_academicas_transicao_eventos | Definir bloqueios legítimos vs defeitos; leitura por escola/ano |
| Integridade académica | fechamento_academico_jobs, fechamento_academico_job_steps, mecanismos de reconciliação histórica e virada | Reutilizar verificações canónicas; não executar correções automaticamente |
| Financeiro | vw_financeiro_mensalidades_reconciliacao_assistida, get_financeiro_mensalidades_reconciliacao_resumo, reconciliação de recibos | Consultar por escola/ano sob demanda; evitar varrer views pesadas no dashboard |
| Uso | audit_logs e AuditPageView; telemetria agregada do Balcão | Cobertura incompleta, logs não são sessões; não publicar ranking como exacto |
| Falhas síncronas | logs Vercel e withExplorerObservability (correlation ID) | Expandir contrato existente para mutações; não duplicar logs no Postgres |

## Segurança
Guard global exige perfil activo no banco, nunca user_metadata. RPCs de diagnóstico preexistentes sem guard de papel são restritas a service_role pela migração 20271205090200; o endpoint verifica autorização antes da leitura privilegiada. Payloads brutos, dados de alunos e mensagens de erro livres não são enviados ao browser.

## Evidência 28/11/2026
270 registos failed/dead de financeiro_recibo_pagamento no Curtume, criados 05–06/10/2026. 246 failed, 24 dead. Todos com erro histórico [object Object], alguns marcados released_stuck_processing. Não provam recibos em falta, falhas novas ou causa SQL específica. Não reprocessar sem verificar idempotência e documentos emitidos.

O worker grava código técnico permitido e fase handler/persist no last_error existente, e regista ID e código no console. Não tenta recuperar retroactivamente uma mensagem que já foi perdida.

## Homologação
- Aplicar migração de grants após homologação, antes de disponibilizar a feature.
- Validar autorização negada a roles escolares, ausência de payload e erros livres na resposta.
- Validar contagens e filtros com a fila real e confirmar custo das consultas.
- Validar CI e browser; separar investigação e eventual reconciliação dos recibos do deploy da interface.
