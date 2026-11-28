# Handoff — Super Admin Command Center
Actualização: 28/11/2026. Fonte de verdade: código, PRs e checks no GitHub. Nunca declarar uma frente concluída só por existir código.

## Estado e evidência
- PR #506 (refactor/super-admin-command-center), HEAD 8549ab8689afded05ba741b65fc1b948e56b44a7: 18/18 checks concluídos com sucesso, 10 workflows. TS2769 corrigido com tuplo explícito. Continua Draft, sem merge.
- PR #507 (fix/super-admin-s1-security), base main 1963afa49529335a6b27370ee193dceb8aa4dce0, primeiro commit c8ba5c5dced0a811130845daa484ef99ec03ed86. Guarda de perfil activo sem confiança em user_metadata, RPCs restritas ao servidor, resposta de cron sem mensagem livre. CI inicial 6/7 workflows verdes; Auth Refresh Recovery falhou por heap Node ~2 GiB, não por erro de TypeScript. Run 46154322064; regressões de autenticação passaram antes do OOM. Aumentado apenas o heap do typecheck para 4 GiB; sem remover verificações.
- Adicionado workflow dedicado de replay integral em Supabase local sem seeds, rollback transaccional de ACL, aplicação/reaplicação, testes SQL e PostgREST. Ainda NÃO homologado. Os testes de metadata não substituem fixtures de perfis reais nas duas escolas.
- A cadeia histórica integral já consta como não homologada em docs/command-center/release-readiness-cc009-020.md; o novo CI tenta realmente o replay, sem substituir por fixture reduzida.

## Âmbito de produto — decisão de 28/11/2026
O Command Center é o workspace global do proprietário da plataforma KLASSE, abrangendo todas as escolas, portais e módulos. As ocorrências históricas de clientes são referências para detectar classes de falhas; não definem o âmbito de entrega. A S4 mantém saúde financeira, infraestrutura, escolas afectadas e reconciliação assistida em leitura, de forma transversal e sem filtros fixos por cliente. A investigação e classificação individual de eventos históricos (SA-19) sai deste sprint; os testes genéricos de idempotência, integridade e diagnóstico seguro continuam relevantes para toda a plataforma. Nenhuma intervenção em dados de uma escola é necessária para aceitar este sprint.

## Roadmap e condições de aceitação
| ID | Estado | Trabalho restante |
|---|---|---|
| SA-16 | Em implementação S1 | Guardas de infraestrutura unificadas; replay histórico bloqueado; PostgREST, testes dinâmicos de papéis, restantes APIs, autoatribuição e reactivação pendentes. |
| SA-17 | Implementação parcial S1 | Loader global único e validação de contagens; confirmar autorização, semântica de acesso e presença, fixtures de duas escolas e CI. |
| SA-20 | Pendente S1 | audit_logs: inventariar e migrar escritores antes de revogar INSERT; restringir leitura global e provar isolamento. |
| SA-01–07 | Parcial #506 + #508 (frontend) | Composição prioritária, cards partilhados e atalhos sem redundância; extrair S2 sobre S1 e homologar 25 rotas, temas, zoom, Modal-First, presença, foco e estados. |
| SA-18 | Pendente S2 | Baseline reproduzível de tráfego, I/O e latência; sem aumento de pedidos/hora. |
| SA-08 | Parcial #506 | Agrupamento causa raiz e filtros, contador consistente, sanitização. |
| SA-09–11 | Pendente S3 | Reutilizar observabilidade síncrona, reconciliação académica e bloqueios; EXPLAIN e índices. |
| SA-12–14 | Pendente S4 | Financeiro, infraestrutura, escolas afectadas, apenas leitura. |
| SA-19 | Fora deste sprint | Reconciliação específica de uma escola: investigação operacional separada, não condiciona a entrega do Command Center. |
| SA-15 | Interface inicial #508; dados pendentes S5 | Modal de utilização do produto com estado indisponível; cobertura, taxonomia, fonte agregada validada, filtros reais e métricas anónimas ainda pendentes. Não publicar ranking fictício. |

## Mapeamento de história
Preservar a #506 e a autoria original. S1 inicial extraiu a guarda e os grants de 9f18cd90 e 9d112efb, com endpoint mínimo compatível com main. O commit 8549ab86 permanece na #506 e será transportado com o serviço de diagnóstico na S3. Os commits 29361a4b, 5d3f320b e 3c1df8c5 contêm protecção de perfil na migração de presença; não reescrever a migração já aplicada. S2–S5 ainda não criadas. Nenhuma força de push.

## Risco P0 — URGENTE, gated
Em main, requireSuperAdminRoute aceitava user_metadata; a #507 corrige a guarda no código, mas produção não foi alterada. A migration 20271205090200 restringe as RPCs a service_role. Confirmar ACL efectiva em leitura e publicar API compatível antes de revogar grants; não aplicar sem autorização. Não usar db push indiscriminado, pois há outras migrations pendentes. Após homologação, aplicar somente a migration aprovada pelo mecanismo de histórico da equipa. Reversão não deve reabrir a exposição sem decisão explícita.
audit_logs: main contém escritores autenticados em /api/audit, recordAuditServer, alteração de senha, conciliação, exportação e fecho académico; revogar INSERT isoladamente quebraria registos. Não atribuir credencial de serviço a payload livre. Migrar escritores com validação e escopo antes de activar a política.

## Próximas acções
1. Ler checks e logs da #507 no HEAD actual; corrigir falhas de replay e tipos sem enfraquecer os testes.
2. Fechar guardas de perfil e server actions, audit_logs e indicadores; validar S1.
3. Extrair S2–S5 em PRs empilhadas, registar mapeamento e evidências por HEAD.
4. Fixtures sintéticas, Playwright autenticado, axe, capturas (25 rotas, 3 temas, 5 viewports, 3 zooms), volume e orçamento de pedidos, CI integral.
5. Produção apenas leitura indispensável; nenhuma migration, merge, deploy, reconciliação ou reprocessamento autorizado. NVDA/VoiceOver e operações gated ficam para o proprietário.

Este documento é cumulativo: cada rodada deve actualizar estados, commits, checks, riscos, decisões e próximos passos. Não confundir o CI de contratos existente com homologação integral.

## Auditoria complementar de segurança e cobertura
- Identificadas duas server actions sem guarda global explícita: runOutboxWorker e forceRefreshFinancialMVs. Ambas passam agora pela mesma autorização do recálculo, antes de qualquer RPC; resposta de erro sem mensagem livre. Não foi elevado o privilégio do cliente RPC, nem executada qualquer acção. O contrato de código não substitui E2E directo e teste de grants. A RPC financeira histórica já revogava authenticated, pelo que o botão pode continuar sem permissão mesmo para Super Admin; não habilitar automaticamente operação privilegiada sem revisão de grants e efeitos.
- SA-15: AuditPageView envia PAGE_VIEW por montagem após sessão e não prova operações concluídas, abandono nem navegação dentro de modal. auditClient encaminha detalhes livres; /api/audit persiste identificadores e IP/UA, não é telemetria anónima. balcaoTelemetry agrega contadores e latência em memória, opt-in, sem sender; não existe recolha central por essa fonte. Ranking exacto não autorizado. Não transportar payload de auditoria como telemetria.

## Rodada seguinte — autorização de infraestrutura
- CI Auth Refresh Recovery no commit d1020368: sucesso (run 46154670959), incluindo typecheck e lint. Replay integral no mesmo commit falhou no run 46154671003: migration histórica 20260202011000_backfill_pagamentos_aluno_id.sql, SQLSTATE 42703 (coluna pagamentos.aluno_id ausente). Não editar migration histórica aplicada nem contornar com fixture reduzida. A homologação integral exige reconciliação do histórico num ambiente descartável, separada do motor financeiro; os testes SQL/PostgREST ainda não chegaram a executar.
- Unificadas guardas em cleanup, cleanup-plan, audit-export, maintenance, maintenance-window e storage/usage, reutilizando requireSuperAdminRoute (perfil activo, sessão válida, sem metadata). infra/usage já usava a guarda, agora também não devolve erro SQL livre. Total: sete endpoints e nove handlers abrangidos pelo novo contrato estático. Nenhum acesso privilegiado novo, nenhuma operação executada.
- Limpeza exige execute booleano verdadeiro; valor textual não autoriza eliminação. Exportação CSV protege fórmulas e responde no-store; exportação histórica ainda contém detalhes por contrato legado e requer avaliação de minimização no SA-20, não é fonte de telemetria anónima.
- Contratos de rotas e acções ligados explicitamente ao CI de autenticação. Não equivalem a testes HTTP autenticados nem prova de RLS.
- Próximo candidato: SA-17, contagens canónicas globais (sem resolver escola seleccionada), e inventário dos restantes endpoints com guardas próprias. Manter SA-20 gated até migrar escritores legítimos. Não alterar produção.

## SA-17 — integridade dos indicadores globais
- Os dois dashboards legados deixam de usar getDashboardData/getChartsData (resolviam escola e ano activos). Loader server-only único, com perfil activo e autorização antes de consultas. Reutiliza RPC admin_get_escola_health_metrics, view vw_pagamentos_status, audit_logs e cliente de serviço existente somente para dois HEAD/count exactos de escolas activas e perfis não eliminados; nenhum identificador devolvido nessas consultas. Não altera RLS, grants, tabelas ou migrations.
- A RPC de escolas é confrontada com a contagem independente; divergência, limite PostgREST, repetição, valor inválido ou falha = indisponível. Soma de alunos activos nas escolas activas, não matrículas históricas. Pagamentos: total por estado validado, não receita monetária; sem denominador não há percentagem. Zero verdadeiro preservado; indisponível = travessão.
- Perfis registados significa perfis não eliminados, não contas com acesso ao portal. Acesso efectivo requer regras por papel (incluindo alunos e bloqueios); não inferir da contagem. Presença continua na S2/PR #506, sem duplicar fonte. A autorização global da view de pagamentos é verificada antes da leitura; prova de isolamento real ainda pendente.
- Removidos indicadores de tendência fictícios e sparkline fixa no KPI legado. Corrigidos falsos 100% de saúde, zeros por indisponibilidade e alegações de tempo real/ausência de anomalias. O RPC admin_get_system_health contém MRR estimado a partir de preços fixos por plano: não o apresentar como receita real; card fica indisponível até fonte contratual S4. Outras métricas da página health e CRM ainda precisam auditoria.
- CI final do HEAD b0f84e85: 8/9 workflows verdes; apenas replay integral vermelho (46155031379). Não confundir testes puros com prova de políticas de produção. O novo acesso de serviço é exclusivamente leitura agregada e requer revisão de inventário/segurança e testes negativos antes de integração. Sem intervenção em produção.

- Implementação SA-17: commit 3981a65b, com correcção de estado opcional em 42c03b34. O workflow Auth Refresh Recovery passou em b0f84e85; no HEAD 42c03b34, CI iniciado, Migration Ledger Guard verde e restantes oito workflows em execução na última consulta. Os novos testes SA-17 ainda não homologados. Adicionado contrato de autorização do loader antes do uso da credencial de serviço e de ausência de resolução de tenant. S2/S3 devem reutilizar global-dashboard/global-metrics quando extraírem a #506, não manter dois carregadores globais.
- Índice de actividade é explicitamente heurístico, não SLA nem monitorização de uptime. Contagem de alunos refere-se aos registos activos de escolas activas da RPC existente. A classificação de acesso efectivo e a leitura anónima de uso continuam pendentes. As contagens exactas de perfis são de registos não eliminados; não afirmar que representam utilizadores autenticáveis. Reconciliar semântica com os cards de presença e usuários da #506.
- Próximo: concluir SA-17 (acesso efectivo por papel, testes integrados), depois SA-20 (escritores de auditoria, validação de escopo e políticas). Continuar a corrigir CI sem reescrever migrations históricas.

## Rodada frontend — 28/11/2026 (PR #508)
- Autorização do proprietário: apenas frontend; nenhuma intervenção na segurança, dados, APIs, RPCs, migrations ou produção.
- PR #508, branch refactor/super-admin-frontend-polish-20261128, HEAD dc623dd9fcf03307b4fb27f2f9532019bc2c08fe, base refactor/super-admin-command-center no 8549ab86. Delta de seis ficheiros (quatro componentes/navegação e dois contratos de teste). Escolha: revisão incremental sobre #506 para não duplicar o workspace já implementado; NÃO equivale à extracção S2 sobre S1/#507. Preservar #506 e transportar estes commits de apresentação quando S2 for extraída; não integrar #508 directamente na main.
- Prioridade: utilizadores activos na janela de cinco minutos, falhas de processamento da fila assíncrona e saúde das escolas, seguidos de escolas activas, utilizadores registados e alunos activos. Reutilização de OperationalMetricCard e ModalShell; dados indisponíveis não passam a zero. Eliminação de atalhos redundantes para escolas, utilizadores e saúde; acompanhamento da rede permanece no indicador de alunos. Comunicação permanece acessível nas acções rápidas. Indicadores actuais não são novos nem provam contagem global exacta (SA-17).
- Utilização do produto: card em Análise e ferramentas, rota lógica no mesmo workspace e painel com estados indisponíveis para acessos por módulo, utilizadores únicos, operações concluídas, abandono, tempo activo e erros por módulo. Nenhum ranking, nenhum filtro inerte, nenhum pedido adicional ou instrumentação. A implementação da fonte e visualização de rankings/filtros reais continua SA-15/S5.
- Falhas de processamento não abrangem todos os erros de API; não alargar o significado do contador. Saúde das escolas não equivale à saúde de toda a infraestrutura. MRR/ARR, indicadores de infraestrutura e observabilidade síncrona continuam dependentes das frentes respectivas; não apresentar valores fictícios.
- Evidência: #508 em Draft; na primeira consulta, workflow Balcao academic operations em fila. CI e homologação visual do HEAD ainda não concluídos. Asserções estáticas de apresentação adicionadas; não substituem sessão autenticada, axe, matriz de 25 rotas ou baseline SA-18. Nenhum merge/deploy.
- Estado S1 observado no HEAD b0f84e85 antes desta actualização documental: oito de nove workflows aprovados, Super Admin diagnostics — full schema continua em falha. Não investigar nesta rodada frontend. Risco P0 e demais gates permanecem.
