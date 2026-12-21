# P0 — Refresh do boletim: baseline e plano incremental

Data: 2026-12-21 UTC  
Branch: `perf/boletim-refresh-incremental-v1`

## Baseline confirmado em produção

- `internal.refresh_boletim_if_dirty()` está activo no job 198 (`12 * * * *`).
- Execuções sem alterações terminam em 0,01–0,04 s.
- Execuções com alterações duram 20–39 s.
- Uma execução medida escreveu 53.395 blocos temporários: 437,4 MB.
- O acumulado observado em `pg_stat_statements` é 15,8 GiB de blocos temporários escritos.
- Não foi observado novo cancelamento PostgreSQL por timeout.

## Separação da #832

A #832 já está efectiva em produção:

- o RPC do mapa lê directamente `internal.mv_boletim_por_matricula`;
- a autorização pedagógica é resolvida uma vez por RPC;
- o índice `ix_mv_boletim_escola_turma_matricula` foi usado 827 vezes;
- 57 chamadas do RPC têm média de 495 ms.

A #832 resolve o timeout do mapa de aproveitamento. Não é a causa dos temporários do refresh.

## Decisão

Não aumentar limites de infraestrutura, não remover a #832 e não aplicar alterações especulativas em `work_mem`.

O refresh global é o custo residual. A solução deve reduzir o conjunto recalculado, preservando o contrato da MV existente.

## Implementado nesta branch — fila V1

Ficheiro: `supabase/migration_candidates/boletim_refresh_school_queue_v1.sql`

- Cria `internal.boletim_refresh_school_queue`, privada e deduplicada por `escola_id`.
- Instala 24 triggers statement-level: INSERT, UPDATE e DELETE para cada uma das oito fontes.
- UPDATE usa tabelas de transição novas e antigas, permitindo enfileirar ambos os tenants quando uma matrícula muda de escola.
- Uma operação em lote gera no máximo uma linha por escola afectada.
- A fila não troca a MV, o cron nem qualquer consumidor.

Gate estrutural: `supabase/ops/tests/boletim_refresh_school_queue_v1.sql`.

## Implementado nesta branch — cache sombra V1

Ficheiro: `supabase/migration_candidates/boletim_refresh_school_cache_v1.sql`

- Cria `internal.boletim_por_matricula_school_cache` com o mesmo esquema da MV.
- Recalcula apenas uma escola usando a definição canónica da MV filtrada por `escola_id`.
- Inclui worker limitado a 20 escolas e tratamento de erro por escola.
- Continua sem cron e sem troca de consumidor.

Gate de paridade: `supabase/ops/tests/boletim_refresh_school_cache_parity.sql`.

## Gate PG17 adicionado

Workflow: `.github/workflows/boletim-refresh-incremental-pg17.yml`.

- Sobe PostgreSQL 17.6 descartável.
- Instala fixture académica, fila e cache.
- Verifica 24 triggers, deduplicação por escola e rollback.
- Executa paridade bidireccional com `EXCEPT ALL`.
- Falha se a fonte estiver a mover-se ou se houver uma única diferença.

A fixture não autoriza promover o candidato automaticamente; apenas torna a prova reproduzível e bloqueante no CI.

## Resultado da prova em produção

A comparação não foi certificada porque a fonte estava a mover-se:

- antes da prova: `dirty_version=16260`, `refreshed_version=16172`;
- depois: continuaram a surgir novas versões;
- uma tentativa encontrou 66 diferenças, principalmente em `notas_por_tipo`, compatíveis com alterações entre o snapshot da MV e o cálculo do cache.

Isto não é uma aprovação nem uma reprovação semântica. O gate agora aborta explicitamente quando `dirty_version <> refreshed_version` ou muda durante a comparação. A prova válida será executada no PG17 descartável estável.

## Critérios de aceitação

- Paridade bidireccional exacta com a MV actual.
- RLS e isolamento por escola preservados.
- Nenhum refresh global durante uma alteração de uma só escola.
- Redução mínima de 70% nos blocos temporários para o cenário de uma escola.
- Sem regressão nos RPCs de boletim, pautas, mapas e documentos.
- Rollback para a MV actual em uma transacção.
