# KLASSE — processamento assíncrono de documentos e operações pesadas

Data: 2026-12-06. Estado: proposta de arquitectura / backlog, não implementada.
Escopo desta PR: documentação apenas. Independente da PR #556 (hardening documental); não bloquear o onboarding do Zinga.

## Decisão

Concentrar a orquestração durável de trabalhos demorados no Inngest, não migrar toda a aplicação. Next.js mantém autenticação, autorização de entrada, interacção e operações HTTP curtas. PostgreSQL permanece autoridade de dados, transacções, idempotência e auditoria; Supabase Storage guarda artefactos privados. Inngest não substitui RLS, locks, integridade transaccional nem autorização.

Importante: Inngest orquestra steps executados no host da aplicação (serve/worker), não transfere automaticamente CPU e memória para fora da Vercel. Medir limites de duração, memória, payload, custos de invocações e concorrência; se necessário, deslocar execução de renderização para um worker Node dedicado mantendo a mesma autoridade e contratos. Não pressupor que a migração de hosting é necessária.

## Inventário inicial

| Fluxo | Estado conhecido / proposta |
| --- | --- |
| Pauta geral oficial individual | Rota Next.js: apps/web/src/app/api/secretaria/turmas/[id]/pauta-geral/oficial/route.ts. Migrar renderização e publicação para execução durável após #556. |
| Pauta anual oficial individual | Rota Next.js: apps/web/src/app/api/secretaria/turmas/[id]/pauta-anual/oficial/route.ts. Mesmo contrato. |
| Fecho de frequência | Rota Next.js: apps/web/src/app/api/escola/[id]/admin/frequencias/fechar-periodo/route.ts. Preservar fecho transaccional; geração PDF assíncrona após commit, se autorizada. |
| Lotes de pautas e documentos | apps/web/src/inngest/functions/pautas-lote.ts; evento docs/pautas-lote.requested. Reutilizar o worker e os estados existentes, sem duplicar função ou evento por conveniência. |
| Publicação Balcão | Reutilizar balcao-pauta-publication.ts e o protocolo de reserva/confirmar/falhar. A autoridade job-native de pauta-lote-publication.ts é candidata na #556; não assumir instalação/activação. |
| Outbox | Reaproveitar mecanismos existentes de outbox; auditar a cobertura real, dispatch durável e reconciliação antes de propor alterações. |
| Outros PDFs, boletins, certificados, listas, Excel e ZIP | Inventariar renderizadores, emissão, filas e eventos existentes antes de migrar; não duplicar o que já está assíncrono. |
| Importação em massa, relatórios pesados, e-mails/notificações, reconciliações periódicas | Backlog posterior por evidência de latência, volume e necessidade de retry. Preservar mecanismos existentes. |

O inventário de pautas baseia-se na revisão da #556 e nos caminhos conhecidos. Não equivale a auditoria integral de todos os handlers, funções registadas, configurações de produção ou limites de infraestrutura.

## Fronteiras e autoridade

- Síncrono: autenticar, validar escola/actor/ano/turma/período, autorização actual, validar input, reservar/enfileirar atomicamente e devolver o estado; leituras leves; matrículas individuais, notas, pagamentos, transferências e respectivos lançamentos/recibos contabilísticos continuam transaccionais no PostgreSQL. A renderização de um recibo após o pagamento pode ser assíncrona sem alterar o registo financeiro.
- Assíncrono: processamento pesado, renderização, upload, verificação, reconciliação e notificações posteriores ao commit. A eventual publicação oficial só se torna SUCCESS depois da transacção de confirmação autorizada.
- Reutilizar pautas_oficiais, balcao_academic_operacoes, pautas_lote_jobs, pautas_lote_itens e a versão da fonte académica existente/proposta na #556. Não inventar nova tabela de jobs, ledger ou estado paralelo antes de demonstrar lacuna.
- Avaliar representar emissão individual como lote de uma turma no mecanismo actual, com adaptador de entrada e experiência individual. A decisão depende de paridade de papéis, escopo, estados e contrato de saída; não forçar callers individuais a criar ZIP ou depender de plano comercial de lote.
- Evento server-side contém identificadores mínimos (job, escola, actor, turma/período/tipo conforme contrato); nunca token de sessão, BI, nomes, notas ou PDF. Actor vem do contexto autenticado no dispatch e não do body. Assinatura/credenciais do transporte não substituem validação no banco.
- Worker usa identidade técnica server-only e autoridade restrita ao job, não sessão humana simulada. Revalidar vínculo, escola, job, item, papel, conta, autorização corrente e política de revogação/sessão conforme operação antes de ler ou publicar; revalidar na confirmação, não apenas antes de renderizar. Cancelamento e falha não podem ampliar autoridade. RPCs privilegiadas com ACL mínima e validação explícita de escopo; nenhuma escrita transversal service_role sem guarda.
- Publicação de pauta individual e lote compartilham protocolo, versão, locks e linha canónica. Detectar alterações de fonte entre reserva e confirmação; MV anual fresca quando aplicável. Preservar documentos publicados, não sobrescrever por retry; correcções/reemissões são versionadas e auditadas. Não abrir gate #556 antes da homologação coordenada.

## Fluxo proposto

1. API autenticada valida contexto e operação, cria/reutiliza reserva e intenção de dispatch na mesma transacção quando suportado pelo mecanismo existente; commit antes de emitir evento. Reconciliador de outbox recupera falhas entre commit e dispatch.
2. Devolver HTTP 202 e identificador/estado existente (ou sucesso imediato quando PDF já publicado é reutilizável), sem aguardar renderização. Manter compatibilidade de GET/JSON/download; não introduzir mutação em GET novo. Inventariar clientes antes de mudar contrato.
3. Worker valida escopo e autoridade, adquire claim/token idempotente e congela versão da fonte. Renderiza com builders existentes em steps limitados, gera PDF e checksum SHA-256, envia para path privado e exclusivo com upsert:false no caminho endurecido.
4. Confirma bytes/metadata e versão no contrato canónico, transaccionalmente; estado SUCCESS só após confirmação. Falhas recuperáveis são reprocessadas sem duplicar publicação; erros de autorização, contexto, versão ou política não são tratados como sucesso nem activam fallback legado. Nova tentativa obtém claim válido. Cancelamento antes de confirmação impede publicação; depois de publicação não apaga histórico.
5. UI acompanha estado durável através de endpoint tenant-scoped; assinar URL curta apenas após autorização actual. Usar polling com backoff enquanto pendente, suspenso em background e terminal; não criar subscrições Realtime indiscriminadas. Recarregar página não perde job. Exibir a acção de reprocessar apenas quando legítima, sem mensagem técnica de compliance.
6. ZIP apenas para lote solicitado; validar cada artefacto contra linha oficial, escola, turma, período e checksum. Não transportar bytes de PDFs/ZIP pelos resultados de steps ou eventos. Limpeza de órfãos e expiração de temporários com retenção e auditoria; preservar originais oficiais.

## Resiliência, capacidade e observabilidade

- Idempotência persistida no DB e chave por operação/versão, não confiar só em deduplicação do evento. Retry após efeito externo sem confirmação deve reconciliar Storage/ledger; nenhuma cobrança ou publicação duplicada.
- Concorrência por job e por tenant, com limite global adequado ao PostgreSQL/Storage; medir contenção por turma/período e versão global da fonte. Inngest limita execução de steps, não oferece por si só exclusão mútua de transacções.
- Limitar fan-out, memória, bytes, número de queries, duração de cada step e retries; backpressure e justiça entre escolas. Não devolver PDFs ou dados pessoais em logs/step results. Separar falhas transitórias das terminais; reprocessamento auditável e recuperação de jobs abandonados.
- Métricas: latência de aceitação HTTP (p50/p95/p99), tempo de fila e processamento, retry/falha, jobs órfãos, duplicados, CPU/memória, invocações e custos por documento/escola; correlacionar job_id, operação e run_id em logs e central de suporte existente. Nunca expor PII em observabilidade.
- Definir SLO e orçamento de concorrência com baseline real do piloto; metas iniciais propostas, não medidas: aceitação HTTP p95 inferior a 1s em condições normais e zero duplicações de publicação em testes de corrida. Ajustar após medição e sem comprometer integridade.

## Implementação incremental (backlog, não autorizada por esta PR)

P0 — concluir integração compatível e homologação Auth/HTTP/Storage da #556; manter flags fechadas; inventariar worker, dispatch, outbox, UI e filas em main. Medir baseline; não instalar fence/ACL ou activar flag isoladamente. Definir drenagem/rollback de jobs anteriores.
P1 — pauta individual trimestral e anual: reutilizar motor, workers/filas e builders existentes, aceitar 202, reusar SUCCESS, preservar modo de acesso/download. Comparar saída dos documentos, testar papéis, planos, ano e períodos, oferecer status persistente no portal.
P2 — retirar renderização do caminho crítico do fecho de frequência, mantendo transacção e resultado do fecho; autorização da emissão e dispatch após commit. Testar fechamento sem documento, retry e recuperação.
P3 — consolidar os restantes documentos e exportações pesadas com os mecanismos de lote existentes. Inventariar antes de alterar cada fluxo.
P4 — avaliar importações, relatórios, notificações e reconciliações. Nunca converter escrituras financeiras/académicas atómicas em sequências de eventos sem contrato transaccional.
P5 — dimensionar host de execução apenas se métricas justificarem; manter rollback e isolamento por escola.

## Critérios de aceitação e rollout

- Testes reais em ambiente isolado: Auth, HTTP, Storage, dispatch/worker com actor real de teste, duas escolas, papéis autorizados e não autorizados, job adulterado, JWT antigo/revogação, ano/turma/período indevidos.
- Duplicação de eventos, cliques, retries depois de upload, corrida com notas/transferência, cancelamento, versão obsoleta, falha de dispatch e recuperação, checksum/path incorrectos, reemissão, ausência de PII e reutilização de publicação oficial.
- Regressão de emissão individual, batch/ZIP, fecho de frequência e download; paridade de permissões e resultados; fluxo mobile com progresso persistente. Medir carga com múltiplos tenants; nenhuma regressão financeira.
- Feature gate fechado por padrão até comprovar schema/ACL/SDK/host e testes integrados. Activação coordenada, ambiente sintético primeiro, depois piloto controlado; rollback mantém dados oficiais e compatibilidade de jobs existentes. Sem replay histórico financeiro.
- Nenhuma alteração funcional, migração, merge da #556, deploy ou activação nesta PR documental.

## Referências

- PR #556: https://github.com/moxi-edtech/moxi-edtech/pull/556
- Inngest, execução no host: https://www.inngest.com/docs/durable-execution/deploying-functions/platforms
- Concorrência: https://www.inngest.com/docs/functions/concurrency
- Retries: https://www.inngest.com/docs/durable-execution/guides-and-advanced/error-handling/retries
- Durable workflows e idempotência: https://www.inngest.com/docs/durable-execution/durable-workflows
