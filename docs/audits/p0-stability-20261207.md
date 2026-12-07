# P0 — Estabilidade, desempenho e disponibilidade

Incidente de 2026-12-07. Escopo: K12/App, Auth e dependências compartilhadas; sem deploy em Formação. Não alterar RLS, revogação de sessões, pagamentos, recibos ou eventos para recuperar disponibilidade.

## Evidência e limites
- Produção App: commit 03439fa3414af1a746ca6911e1a2b0765cd30577, deployment dpl_9MQc9NSncTYUgNXwbpovYZgJSwyG, READY e domínio confirmado após promoção.
- Versão anterior: middleware interrompido aos 25s; Auth, PostgREST e PostgreSQL também apresentaram timeouts. Reinício às 14:38:30 UTC recuperou temporariamente.
- 15:59:37 UTC: 20/60 conexões de cliente, zero espera por Lock; nenhum erro/fatal Vercel retornado na janela de 5min. PostgREST: 34 entradas de timeout desde 15:44:45 UTC, predominantemente Warp timeout manager. Não equivale a 34 pedidos distintos.
- Na janela após 15:44:45 UTC, jobs 201 e 221: 15 sucessos cada, zero falhas, máximos 1,02s e 0,90s. Antes: 8 falhas cada na janela de uma hora.
- pg_stat_statements reset: 2025-09-05. RPC get_secretaria_produtividade_hoje: 107837 chamadas, média acumulada 1095,5ms; **zero novas chamadas** entre amostras 15:44:45 e 15:59:37 UTC. Não atribuir a queda actual a esta RPC com base no ranking histórico. O Dashboard já solicita produtividade apenas ao abrir os painéis operacionais ou actualizar.
- Realtime queryid 3027778955771660921: delta 1658 chamadas e 15058ms acumulados em aproximadamente 892s (~1,86 chamadas/s). Não comprova saturação. Outra variante de list_changes permaneceu sem delta.
- Outbox queryid -3423341523592030498: delta 15 chamadas e 4445,1ms acumulados. Não confundir tempo de execução com CPU.
- Cinco jobs de relatórios suspensos anteriormente (166,168,196,197,215). Preservar configuração para retoma coordenada; indicadores podem estar desactualizados.
- Causa raiz física ainda não demonstrada. Solicitar métricas de CPU, memória/swap, latência I/O, pool e rede no intervalo do incidente ao suporte Supabase.

## Sprint 0 — observabilidade / contenção
1. Amostrar pg_stat_statements por delta (calls, total_exec_time, blocks, temp), não resetar contadores. Correlacionar minuto UTC com PostgREST, Auth, middleware, cron.job_run_details e Inngest.
2. Medir a proporção de 5xx, p95/p99, conexões activas, espera e idade das filas. Distinguir erro controlado 503 de indisponibilidade efectiva.
3. Smoke autenticado em duas escolas com permissões reais e sintéticas autorizadas, sem usar dados de alunos nos relatórios. Testar login, pesquisa, dossier, recebimentos, matrícula e pagamentos com isolamento negativo entre escolas.
4. Não suspender workers essenciais enquanto as filas estiverem a ser processadas normalmente. Não apagar eventos, nem reexecutar indiscriminadamente. Consultar fila/leases antes de qualquer pausa.
5. Manter Auth e Formação fora do release salvo necessidade comprovada e autorização.

## Sprint 1 — redução de carga
- Inventariar 46 jobs activos, horários e dependências. Candidatos a escalonamento: 54/190 (mesmo minuto), 157/217 (mesmo minuto), 191/194 (mesmo minuto), 192/208 e 210/218. Manter frequência de operações essenciais. Comparar funções e read models antes de eliminar duplicações.
- Verificar o contrato de Inngest e opções de concorrência na versão instalada. A função push já usa concurrency:1 e recuperação a cada 5min; não criar um segundo worker. Auditar retries, backlog e concorrência agregada entre funções.
- Medir produtividade com actor autorizado e EXPLAIN dos blocos internos. Preservar os filtros por actor e tenant, sem cache partilhada de dados pessoais.
- Auditar subscrições Realtime, publications e filtros; retirar apenas subscrições redundantes depois de validar actualização dos portais.
- Middleware: limite de resposta de 10s é contenção, não cancelamento comprovado de todo o trabalho upstream. Auditar propagação de AbortSignal e singleflight sem reutilizar autorização entre pedidos.

## Critérios propostos de recuperação
- 60 minutos sem 504 de middleware e sem reincidência dos timeouts de Auth.
- Login e fluxos essenciais homologados em Curtume e Zinga.
- Sem erros persistentes em workers essenciais, backlog e idade da fila sob controlo, sem recibos duplicados.
- Medir p95 de login, pesquisa e dossier; propor objectivos após baseline real. Não prometer SLA ainda.
- RLS e revogação intactas; zero acesso cruzado.
- Retoma dos cinco jobs por grupos pequenos, com critérios de reversão. Não reactivar todos simultaneamente.

## SQL de amostragem (read-only)
```sql
select now() as sampled_at, queryid::text, calls, total_exec_time,
       shared_blks_read, temp_blks_written
from extensions.pg_stat_statements
where dbid = (select oid from pg_database where datname=current_database())
order by total_exec_time desc limit 50;
```
Comparar duas amostras pelo queryid, ignorando deltas negativos ou períodos após reset. Não executar EXPLAIN ANALYZE indiscriminadamente em produção durante incidente.

## Estado
Diagnóstico inicial e contenção de aplicação publicados. Sem alteração adicional de compute, cron, workers ou schema nesta etapa. Sem confirmação de estabilidade definitiva nem de causa raiz. 
