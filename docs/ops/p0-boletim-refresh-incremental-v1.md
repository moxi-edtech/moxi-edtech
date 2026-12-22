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
- Instala 27 triggers statement-level: INSERT, UPDATE e DELETE nas oito fontes directas e em `internal.matricula_curricular_opcoes` (dependência real da elegibilidade curricular).
- UPDATE usa tabelas de transição novas e antigas, permitindo enfileirar ambos os tenants quando uma matrícula muda de escola.
- Uma operação em lote gera no máximo uma linha por escola afectada e incrementa a geração da fila. As escolas existentes são semeadas a partir de matrículas/MV.
- A fila não troca a MV, o cron nem qualquer consumidor.

Gate estrutural: `supabase/ops/tests/boletim_refresh_school_queue_v1.sql`.

## Implementado nesta branch — cache sombra V1

Ficheiro: `supabase/migration_candidates/boletim_refresh_school_cache_v1.sql`

- Cria `internal.boletim_por_matricula_school_cache` com o mesmo esquema da MV.
- Recalcula apenas uma escola reutilizando a definição instalada da MV, com predicado na CTE base de matrículas e filtro final de tenant. Se mudar o ponto de ancoragem, a operação falha sem perder o cache.
- Inclui worker limitado a 20 escolas, com lock advisory só entre workers e ACK condicionado à geração. As marcas novas não ficam bloqueadas durante o cálculo; na falha permanece o cache anterior e regista-se apenas SQLSTATE. Tabelas privadas com RLS e ACL revogadas.
- Continua sem cron e sem troca de consumidor.

Gate de paridade: `supabase/ops/tests/boletim_refresh_school_cache_parity.sql`.

## Gate PG17 adicionado

Workflow: `.github/workflows/boletim-refresh-incremental-pg17.yml`.

- Sobe PostgreSQL 17.6 descartável.
- Instala fixture académica, fila e cache.
- Verifica os 27 triggers pelos atributos de `pg_trigger` (não pela ordem textual de `pg_get_triggerdef`), deduplicação por escola, ambos os tenants em UPDATE, dependência de opções curriculares, ACL e rollback.
- Executa paridade bidireccional com `EXCEPT ALL` usando a definição canónica instalada (hash de metadata `90b5a8ef1c01bb746b3ad57cbc24ab0f`), funções de avaliação e fontes sintéticas; valida todas as escolas antes e após alteração de uma escola, incluindo RAA, isenção, notas em falta e opção curricular.
- Falha se a fonte estiver a mover-se ou se houver uma única diferença.

A fixture não autoriza promover o candidato automaticamente; apenas torna a prova reproduzível e bloqueante no CI. Escala: três escolas com 1.150, 929 e 38 matrículas (contagens de produção consultadas sem dados pessoais), ampliadas sinteticamente para 5.000 matrículas. `EXPLAIN (ANALYZE, BUFFERS)` compara a consulta global e o mesmo cálculo filtrado (work_mem 3.500 kB observado); redução <70% de blocos temporários ou baseline zero falham explicitamente. Isto não é uma medição de cron em produção.

## Resultado da prova em produção

A comparação não foi certificada porque a fonte estava a mover-se:

- antes da prova: `dirty_version=16260`, `refreshed_version=16172`;
- depois: continuaram a surgir novas versões;
- uma tentativa encontrou 66 diferenças, principalmente em `notas_por_tipo`, compatíveis com alterações entre o snapshot da MV e o cálculo do cache.

Isto não é uma aprovação nem uma reprovação semântica. O gate agora aborta explicitamente quando `dirty_version <> refreshed_version` ou muda durante a comparação. A prova válida será executada no PG17 descartável estável. O código não altera a definição canónica (nem a ordenação de `jsonb_object_agg`); caso surjam avaliações de chave duplicada, investigar no domínio antes de certificar paridade. A inspeção em 22/12 encontrou zero grupos duplicados nas avaliações por turma/disciplina, ano, período e chave.

## Estado do gate 22/12

A execução anterior do CI falhou em `QUEUE_TRANSITION_TABLES_MISSING`; o DDL dos dois candidatos tinha passado. A verificação dependia da ordem de texto emitida pelo PostgreSQL para tabelas de transição. A correcção consulta os atributos estruturais do catálogo e amplia o cenário, que antes continha apenas três linhas pré-calculadas e não exercitava os JOINs/agregados reais. A inspectão read-only dos triggers globais confirmou as nove fontes, mas `UPDATE OF` não inclui `turma_disciplinas.avaliacao_modelo_snapshot`, `curso_matriz.obrigatoria`/`grupo_opcao_turma`, `matriculas.session_id` nem `modelos_avaliacao.tipo`. O candidato usa UPDATE de todas as colunas (as transition tables não podem ser combinadas com UPDATE OF) e os testes verificam a emissão por esses campos e a paridade após alterações efectivas de snapshots, modelo e contexto de opção. A MV e os triggers globais permanecem intocados; numa futura comparação em produção, dirty_version=refreshed_version sozinho não é evidência suficiente de actualidade da MV. Os cinco joins directos da MV também foram verificados por contagens de diferenças de tenant, todos zero na leitura de 22/12. Aguardam-se resultado e métricas deste head; nenhum PASS de desempenho ou homologação é antecipado. A concorrência com sessões independentes, a prova de paridade próxima da escala e o plano de reversão devem ser confirmados antes de promoção para os leitores. Job 198/MV e job 218 mantidos.

## Critérios de aceitação

- Paridade bidireccional exacta com a MV actual.
- RLS e isolamento por escola preservados.
- Nenhum refresh global durante uma alteração de uma só escola.
- Redução mínima de 70% nos blocos temporários para o cenário de uma escola.
- Sem regressão nos RPCs de boletim, pautas, mapas e documentos.
- Rollback para a MV actual em uma transacção.
