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
| SA-20 | Implementação parcial S1 | Entrada HTTP de browser limitada; inventário e migração dos restantes escritores, RLS/grants e testes reais ainda pendentes. |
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

## Double check — Theme Switcher (frontend #508)
- HEAD de código 20ea7f7fad54c01b6bcd209409597ba8b5334a92. Revisada cadeia RootLayout (script antes do paint), ThemeProvider (html.dark + colorScheme, localStorage, media query e sincronização entre abas), AppShell/Topbar (superadmin elegível), ModalShell/Radix (portal herda tokens do html) e PORTAL_PAGE_INSET. Não foi criado um segundo provider nem alterada a política light-only do aluno/professor.
- Corrigidos resíduos em WidgetStates (erro financeiro com superfície e texto semânticos), ChartsSection (atraso com bg-destructive; eficiência com foreground), onboarding (ícones e título de rejeição) e parceiros (ícone de mensagem com contraste escuro). Preservada a marca WhatsApp e identidade KLASSE. Esta revisão de pontos críticos não equivale a inventário visual exaustivo de 25 rotas.
- Fixture ThemeSwitcherVisualFixture usa a rota sintética /super-admin e componentes reais OperationalMetricCard, ChartsSection, ProductUsageWorkspace e ModalShell, sem pedidos de dados. Suite theme-operational-smoke ampliada com 48 configurações (4 viewports × 3 zooms × Claro/Escuro/Sistema em ambas as preferências do SO), contraste, overflow, herança de tema no portal Radix e persistência após reload. Verificação de CI pendente no novo HEAD; não confundir fixture sintética com sessão autenticada ou cobertura de todas as rotas.
- Mantidas as margens partilhadas da #506 (PORTAL_PAGE_INSET) e a restrição exclusivamente frontend. Sem alteração de APIs, SQL, RLS, migrations, merge ou deploy. Restam homologação visual integral, validação do CI e extracção S2; gates S1 permanecem independentes.

## SA-20 — primeira etapa: entrada de auditoria de browser
- HEAD 12808fc4 (inclui handoff da #508): 4/9 workflows verdes; três falhas TypeScript TS2322 por id numérico de audit_logs vs Activity.id string (Auth, Balcao, Gracefulness) e Theme Switcher Guard por text-gray-600 na linha MRR, além do replay histórico. Corrigidos na origem com String(log.id) e token text-muted-foreground. Sem desactivar checks.
- /api/audit aceita somente PAGE_VIEW e a declaração de alteração de senha da UI, agora distinguida como CLIENT_REPORTED_PASSWORD_CHANGE; não aceita acções de negócio arbitrárias. Validação da sessão e perfil activo, papel de portal baseado em escola_users.papel e vínculo directo sem cache, e guarda global explícita; navegação global sem escola não herda tenant seleccionado. Conta com perfil activo sem vínculo escolar não autoriza evento de escola. A compatibilidade de todos os papéis reais, incluindo aluno/encarregado e casos de múltiplas escolas, precisa de E2E antes de integração.
- Navegação cliente usa entidade de lista fechada; desconhecida vira page (não usar em ranking de módulos). Não persiste detalhes fornecidos, identificador de alvo, IP ou user-agent do browser nesta entrada. Actor, escola e role derivados no servidor; payload mantém stream audit_logs com source client_reported. O cliente também deixa de transmitir detalhes/IDs. Sem service_role, sem nova tabela, sem nova migration nesta etapa. A declaração de senha de browser não comprova alteração real; caminho autenticado do servidor continua separado. Feed global exclui declaração não verificada de senha e PAGE_VIEW.
- Contratos unitários de parsing e papéis ligados ao CI. O POST ainda usa o cliente autenticado; políticas/grants de INSERT directo permanecem, logo nenhum evento histórico ou mesmo marcado source pode ser considerado autenticado por origem enquanto a escrita directa existir. Não anunciar SA-20 fechado.
- Inventário inicial: recordAuditServer (helper), /api/aluno/perfil/senha, exports PDF/XLSX secretaria, conciliação financeira, fecho académico e RPCs/triggers transaccionais, cron onboarding. Precisamos de inventário completo e migração por contrato (actor/escola/operação verificados no servidor) antes de revogar escrita directa; preservar atomicidade SQL e não transformar payload arbitrário em operação service_role. Revisar leitura de audit_logs (incluindo linhas escola_id NULL) e retenção; exportação ainda inclui detalhes legados.
- Próximos gates: fixtures de duas escolas com perfis reais sintéticos, POST e REST directos negativos, política efectiva, testes de todas as rotas/escritores e classificação de eventos legados como não verificados; não inferir falha real nem ranking fiável de evento reportado por browser. Sem merge, deploy, migration ou execução operacional.

- Reconciliado com o handoff concorrente e2959ae0 da #508, sem perder evidências ou reescrever história.

## Auditoria de interface por rota — PR #508
- HEAD de código: 41be64b890becdd18671b53bf453903f5ffb9943, Draft, base #506. 39 ficheiros no delta acumulado; alterações limitadas a páginas/componentes de apresentação, CSS, fixtures e testes. Nenhum merge ou deploy, nenhum acesso/mutação de dados reais.
- Inventário explícito: 25 page.tsx (23 superfícies + 2 aliases), conferidos no código. A tabela abaixo regista revisão de classes e composição; NÃO equivale a uma captura autenticada de cada rota. A inspeção de componentes dependentes priorizou os principais responsáveis pelos layouts; não declarar eliminação exaustiva de todos os resíduos transitivos.
- Margem canónica PORTAL_PAGE_INSET continua definida uma vez no layout. Padding interno de cards, formulários e modal é intencional; retirados os pb-12/16/20 redundantes da raiz da dashboard, comunicação e edição de escola. Mantidas larguras locais de wizard/empty state. Ajustadas abas de saúde e onboarding para crescer e quebrar linhas. A tabela de escolas tem células e cabeçalhos com px-4/py-3, acções sempre visíveis, scroll local com região acessível e empty state responsivo.
- Tokens: superfícies, bordas, erros e acções secundárias adaptados ao tema; botões primários dourados e texto legível; raios xl nos controlos/cobranças/monitorização. Preservados estados semânticos, identidade cultural e WhatsApp. Mermaid da rota de fluxos recebe overrides CSS escopados aos tokens de tema, sem alterar outros diagramas nem o motor de renderização.
- CI do HEAD anterior 20ea7f7: Theme Switcher Guard passou (run 46155767065, jobs 141011978663 e 141011978891; logs: PASS 48 configurações Super Admin e 48 operacionais). KLASSE IA Usability Gate falhou no lint (run 46155767052, job 141011962681): react-hooks/purity, Date.now() em app/super-admin/page.tsx, herdado de #506. Não alterar cálculo de risco ou consultas nesta rodada exclusivamente visual; separar preparação do snapshot server-side na frente própria, sem desactivar lint. Workflows anteriores cancelados por novos commits não são aprovação.
- Novo HEAD: 9 workflows em fila na primeira leitura; matriz sintética ampliada com SchoolsTable real, geometria, visibilidade das acções e scroll local. Guard estático lista as 25 rotas e protege os ajustes. Aguardam resultados desse HEAD. Sessão autenticada, captura e revisão de cada rota nos 3 temas/5 viewports/3 zooms e baseline SA-18 continuam pendentes; não houve sessão autenticada de teste disponível nesta rodada. Não publicar antes dos gates S1/S2.

| Rota (prefixo /super-admin) | Revisão do código / correcção |
|---|---|
| / | Inset único, retirado padding inferior duplicado; cards partilhados |
| /dashboard | Alias para /, sem superfície independente |
| /nova | Alias para /escolas/nova, sem superfície independente |
| /health | Abas responsivas, ritmo vertical, raios de Infra/Workers |
| /diagnostics | Componente DiagnosticsDashboard revisto, tokens da base mantidos |
| /debug | Cards, bordas e mensagens de erro semânticos |
| /debug/email-preview | Cards, links, erros e raios uniformizados; HTML de email preservado |
| /escolas | Tabela, alinhamento, empty state, hover/acções, modais e retry |
| /escolas/nova | Estado de sucesso e texto auxiliar adaptados, raio xl |
| /escolas/[id] | Monitorização: raios e indicador de erro |
| /escolas/[id]/edit | Inset, estados, botões, raios, perfil operacional e formulários |
| /usuarios | Erros, hover, revogação e skeleton |
| /usuarios/novo | Contraste do indicador de sucesso; wizard mantido |
| /centros-formacao | Entrada e tabela revistas, sem nova alteração |
| /centros-formacao/novo | Formulário, wizard e estados revistos, sem nova alteração |
| /onboarding | Abas multi-linha, espaçamento, raios, contraste; WhatsApp preservado |
| /marketing | Superfície e resumo comercial revistos, raios do resumo |
| /parceiros | Contraste do ícone de mensagem; formulário revisto |
| /planos | Skeleton e raio do controlo |
| /cobrancas | Acções primárias/segundárias, raio e foco de formulários |
| /subscricoes | Cockpit revisto, sem nova alteração |
| /comissoes | Tabela e estados revistos, sem nova alteração |
| /comunicacao | Removido padding inferior redundante, estados de campo/remoção |
| /operacoes-alunos | Checkbox de risco adaptado; regras intactas |
| /fluxos/criacao-admin | DashboardHeader, padding único e CSS Mermaid semântico |

## CI — S1, verificação do HEAD d42abe28
- 13/14 checks concluídos com sucesso; 8/9 workflows verdes. Auth Refresh Recovery (46156429787), Theme Switcher Guard (46156429777), Balcao academic operations (46156429882), Gracefulness Balcao P0 (46156429822), Migration Ledger Guard, KF2, Portal Consolidation e Next.js Route Segment Integrity aprovados. Corrigidos TS2322 e cor fixa da rodada anterior; testes de contratos e full unit suite verdes.
- Único bloqueio: Full Schema (46156429972), replay sem seeds falha em 20260202011000_backfill_pagamentos_aluno_id.sql, SQLSTATE 42703: coluna p.aluno_id inexistente. Testes de ACL rollback/apply/reapply e PostgREST não executados. Não dispensar nem modificar migrations históricas aplicadas para tornar o CI verde.
- Evidência vinculada ao HEAD d42abe28, não ao commit documental posterior. PR permanece Draft; SA-20 etapa de escrita PostgreSQL, homologação de papéis e isolamento continuam pendentes. Sem merge, deploy, migration ou alteração em produção.

## Produção — aplicação isolada autorizada da migration 20271205090200
- Proprietário autorizou somente a migration específica, sem replay completo, correcção da cadeia histórica, merge ou deploy. SQL exacto da PR #507 aplicado com sucesso. Antes: ambas as RPC SECURITY DEFINER aceitavam authenticated; anon já negado. Depois: anon=false, authenticated=false, service_role=true em get_outbox_status_summary() e get_recent_cron_runs(integer), verificado por has_function_privilege. Ledger gerado pelo executor (20261128150825) reconciliado apenas para a versão canónica 20271205090200 / super_admin_diagnostics_rpc_access. Nenhuma outra migration aplicada, nenhuma alteração de dados escolares ou financeiros.
- Bloqueio de compatibilidade conhecido: app.klasse.ao continua no deployment READY dpl_HsvHZNxowXMhbTNSJ88oXqCWB4yU, commit main 1963afa49529335a6b27370ee193dceb8aa4dce0; a rota de diagnostics ainda usa cliente autenticado e deverá devolver erro de permissão até publicar a API corrigida que usa service_role após guarda de perfil. Não restaurar grants a authenticated como workaround. Nenhum deploy efectuado nesta rodada. O replay histórico e testes de integração continuam pendentes; aplicação isolada não equivale a homologação integral ou CI verde.

## Correcção do lint da dashboard — PR #508
- HEAD anterior 41be64b: 12/15 jobs aprovados, 3 falhas, sem pendentes. Theme Switcher Guard e Portal Visual Fixture Screenshots aprovados; 48 configurações Super Admin e 48 operacionais passaram. Suite unitária 1663 aprovados, 0 falhas, 4 ignorados.
- As três falhas (Balcao Nice-to-have Regression, Balcao Performance Budgets e KLASSE IA Usability Gate) partilham o mesmo erro react-hooks/purity em app/super-admin/page.tsx:67, Date.now() durante a renderização.
- Commits 3c874221, bf8f35d9 e c36d70b6: extraído o carregador autenticado loadDashboardSnapshot na própria página, com amostra única do relógio após as oito consultas existentes. A apresentação, a janela de risco de cinco dias, a data em Luanda e o cálculo de saúde usam o mesmo instante. O helper de saúde recebe um relógio opcional, mantendo os consumidores antigos compatíveis. Nenhuma alteração às consultas, permissões, fórmulas, RPCs ou migrations; nenhum bypass de lint. Contrato de regressão assegura ordem da autorização, snapshot e ausência de relógio implícito no corpo da página.
- HEAD c36d70b63239e9391b59c298ae17715a85713902, PR Draft, mergeable true com base #506 em 8549ab86. Dez workflows iniciados, resultados ainda pendentes. Não declarar CI verde até confirmação desse HEAD; homologação visual autenticada e gates de extracção S2/S1 mantidos. Nenhum merge ou deploy.
