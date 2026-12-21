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
- Instala oito triggers `AFTER ... FOR EACH STATEMENT` com `NEW TABLE` e `OLD TABLE`.
- Uma operação em lote gera no máximo uma linha por escola afectada.
- Alteração de tenant enfileira tanto a escola antiga como a nova.
- A fila não troca a MV, o cron nem qualquer consumidor.

Gate estrutural: `supabase/ops/tests/boletim_refresh_school_queue_v1.sql`.

## Próximo passo obrigatório

Aplicar o candidato apenas numa base descartável PG17 e provar:

1. deduplicação numa operação multi-linha;
2. enfileiramento de ambos os tenants num UPDATE de `escola_id`;
3. ausência de escrita quando a transacção sofre rollback;
4. paridade da saída incremental com a MV canónica usando `EXCEPT ALL`;
5. redução de temporários antes de considerar a troca do consumidor.

## Critérios de aceitação

- Paridade bidireccional exacta com a MV actual.
- RLS e isolamento por escola preservados.
- Nenhum refresh global durante uma alteração de uma só escola.
- Redução mínima de 70% nos blocos temporários para o cenário de uma escola.
- Sem regressão nos RPCs de boletim, pautas, mapas e documentos.
- Rollback para a MV actual em uma transacção.
