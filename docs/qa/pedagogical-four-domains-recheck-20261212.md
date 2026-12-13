# Revalidação dos quatro domínios — PR #667

Base: 1bfd2e1895773208ae612539eaf3222c6587fb62. Branch fix/pedagogical-interface-parity.

- CI da base: signed-jwt-domains falhou durante setup: `must be owner of table objects`. O teste não chegou às chamadas HTTP. Corrigido o instalador da fixture para executar apenas a preparação do Storage no contentor descartável com a autoridade de manutenção, sem alterar owner/ACL do Storage nem o papel dos actores. O novo CI precisa comprovar a correcção.
- Acrescentadas reservas HTTP concorrentes do fecho trimestral com JWT real, claim concorrente do worker (exactamente um vencedor), recusa do fecho anual concorrente, RLS por polo e revogação com o mesmo token. Não equivale à execução anual integral.
- Reexecutados PG17 descartáveis, todos exit 0: `run_pedagogical_agenda.sh`, `run_pedagogical_documents.sh` (inclui Ocupação), `run_pedagogical_artifact_policies.sh`, `run_pedagogical_trusted_queue.sh`. Exercitam escritores canónicos, isolamento, auditoria, paginação, estados e anti-replay. Fixtures reduzidas; não provam emissão legal ou virada anual completa.
- Validação Python: py_compile e git diff --check. Docker local indisponível; novo teste HTTP não executado localmente.
- Novo bloqueio identificado por revisão: SELECT dos objectos também permite assinar URLs na API Storage. A proposta d667 restringe operações de download autenticado preservando a revogação. O teste negativo de assinatura permanece obrigatório. O diff aguarda aprovação exacta; nenhum predicado RLS foi alterado neste incremento.
- Homologação hosted e produção não alteradas. Dependências de privacidade, escritores, políticas aprovadas e cadeia anual devem ser reconciliadas incrementalmente, sem replay histórico; sem activar o perfil antes do gate. Sem novo serviço, custo ou alteração de componentes canónicos.
