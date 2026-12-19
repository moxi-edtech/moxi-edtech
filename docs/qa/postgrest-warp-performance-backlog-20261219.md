# PostgREST/Warp — backlog de execução e handoff

Branch `fix/postgrest-warp-performance`; PR #797 (Draft). Não fazer merge/deploy até certificação. Produção intacta.

## Evidência e diagnóstico

Amostra de 19/12: 866 logs Warp de timeout (não equivalem a 866 falhas HTTP); 44.464 pedidos REST, 44.343 2xx e 2 5xx. RPC `pedagogical_joint_coordinated_v1`: 10 pedidos, p95 69,9 s, máximo 125,217 s, um 5xx. Não está demonstrada causalidade com saturação CPU. Realtime WAL e refresh de MVs são hipóteses separadas.

## Estado e próximos blocos

- [x] 01 — reconciliar main (3f1e8c0e2); voltar a verificar divergência antes de integrar.
- [x] 02 — paginação financeira (6e5a3cce6); testes simulados de >1000 linhas, cap 700 e falha página 2. Pendentes testes persistentes, filtro ano/session legado, escolha determinística da matrícula, collation, consistência entre páginas e homologação real.
- [x] 03 — SWR concorrente (ba88c80a7); testes simulados de deduplicação, abort e resposta obsoleta. Pendentes testes persistentes, HTTP não-2xx, isolamento por sessão, limite de lastAt, reset TabHome e semântica de refresh/throttle; typecheck/browser.
- [ ] 04 — candidato SQL c558c84be preserva checks de integridade e ano. CI PG17 run 50521600421, step 10 aprovado (plan antes/depois, apply, ACL helper, active slots). Isto comprova apenas os cenários executados, não equivalência universal.
- [ ] 05 — optimização RPC: medir e rever plano; confirmar hashes predecessores, owner/EXECUTE do helper e equivalência do snapshot/revision com leitor oficial. Não flexibilizar RLS.
- [ ] 06 — índices: verificar duplicação, selectividade, locks de instalação e convenção das migrações; plano de instalação incremental seguro, sem replay.
- [ ] 07 — Realtime: auditar seis tabelas sem listener, confirmar consumidores e impacto antes de retirar publicação.
- [ ] 08 — crons: auditar nove refreshes */10, dependências, freshness e custo; não alterar cadência sem evidência.
- [ ] 09 — CI/homologação: investigar falha Exportação de listas nominais (run 50521600573), distinguir regressão da branch de falha preexistente; repetir CI na base reconciliada, validar sessões reais e isolamento.
- [ ] 10 — deploy coordenado: aprovação explícita, contratos incrementais, rollback, deploy único Cloudflare, telemetria antes/depois e validação HTTP autenticada.

## Gate 04-A — matriz negativa (P0)

Executar predecessor e candidato com fixtures idênticas, sessões autenticadas e claims válidos. Comparar SQLSTATE, resposta e ausência de mutações. Cobrir Director Geral e Pedagógico (mesma capacidade académica), professor/secretaria sem capacidade requerida, anon, sessão expirada, tenant cruzado, turma fora do polo permitido, turma encerrada, ano inactivo/arquivado/inconsistente, turno inválido, disciplina duplicada, limites 500/501, revisão/token obsoleto ou de outro actor/tenant. Testar ACL de todas as funções privadas, owner efectivo e acesso público apenas authenticated. Registar diferenças intencionais explicitamente. Não alterar permissões para fazer testes passar.

## Gate 04-B — concorrência (P0)

Duas conexões independentes PG17 com barreira determinística, mesma turma/professor/slot e revisão inicial. Testar apply/apply, apply/publicação, apply/atribuição, revisão alterada entre preview/apply e operações disjuntas. Verificar serialização ou rejeição canónica, ausência de deadlock inesperado, grupos duplicados, perda de actualização e escrita parcial. Comparar estado persistido antes/depois, locks e SQLSTATE. Testes repetíveis com timeout e cleanup em DB descartável.

## Gate 04-C — performance (P0)

Benchmark predecessor/candidato em PG17 descartável com mesma fixture, distribuição e índices controlados; separar ganho dos índices do ganho SQL. Medir preview e apply (rollback/reset entre iterações), casos 2/3+ turmas, slots históricos e volume representativo, warm/cold cache documentado, concorrência 1/2/5 sessões. Registar amostras, p50/p95/p99, EXPLAIN (ANALYZE, BUFFERS) dos leitores internos, locks e erros; comparar resultados normalizados e estado persistido. Não usar produção para carga. Não afirmar ganho sem medições; definir orçamento de latência com responsável antes de aprovar release. O p95 histórico de 69,9 s é referência observacional, não baseline controlada.

## Restrições

Sem service_role como bypass, sem enfraquecer RLS, sem replay histórico, sem merge/deploy automático. Corrigir em blocos pequenos e anexar evidência reproduzível de cada gate à PR. CI verde não substitui homologação nem benchmark.
