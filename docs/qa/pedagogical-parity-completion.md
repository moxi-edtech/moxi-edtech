# Paridade académica integral — contrato de conclusão

**Branch única:** `fix/pedagogical-parity-completion`
**Base auditada:** `eae9db4b4b016efe1b0cf06ba02579451b29e4eb` (main, merge #676; inclui #667).
**Data:** 13/12/2026 (Brasil). **Estado:** ABERTA / NO-GO para declaração de paridade integral.

## 1. Resultado exigido pelo produto

O Director Pedagógico (DP) deve operar todas as rotinas estritamente académicas da Direcção-Geral (DG), na mesma experiência: mesma sidebar, topbar, pesquisa, dashboard, cartões, modais/drawers, tabelas, filtros, editores e fluxos canónicos. Não basta que a página exista ou que o botão seja visível. Cada acção autorizada deve chegar ao backend, persistir correctamente e reflectir o resultado nos dois portais, sem depender de um login de DG ou do suporte KLASSE. Diferenças legítimas limitam-se a autoridade, escopo, dados e operações não académicas. Quando uma operação mistura atribuições académicas e financeiras/administrativas, expor a projecção académica e separar a decisão reservada ao actor competente; não abrir uma permissão mais ampla para obter igualdade visual.

Não é um novo portal, nem um refactor geral. Evoluir os componentes existentes, mantendo DG/Secretaria/Professor/Aluno funcionais. A central de atribuição de cargos e perfis, múltiplos papéis, delegação institucional e alternância de áreas pertencem ao KLASSE ID (#550 ou sua frente sucessora); não incluir nesta branch nem tornar essa entrega dependência artificial.

## 2. Base e evidência verificadas

- PR #667 mergeada em 13/12, 16:43:54 UTC, 66 checks success, 2 skipped.
- PR #676 mergeada em 14/12, 00:10:30 UTC (13/12, 21:10 no Brasil), 112 success, 18 skipped. HEAD da main acima. O antigo `fix/pedagogical-dashboard-backlog` (fd82b88bb) está incluído na main. Não voltar a desenvolver nas branches já integradas; não cherry-pick novamente esses commits.
- `director-routes.ts` projecta a sidebar de Operações sobre aliases exactos e competências; `direccao/page.tsx` usa AppShell. DP usa DirectorAcademicDashboard → PedagogicalDashboardPresentation; DG (mode=operacoes) usa EscolaAdminDashboardContent. Partilham OperationsDashboardHeading/Overview, EstadoVitalBanner, OperacoesPainelHub, QuickActionsSection e componentes de cartões/modais. Ainda são composições distintas. Não afirmar igualdade visual sem percorrer ambos os portais reais.
- Consulta read-only em produção e homologação confirmou `institutional_staff_rollout`: produção tem Zinga, Curtume e Escola KLASSE; cada uma tem master activo, 9 gates verdadeiros (classes, atribuições, alterações, horários, sincronização, editor, notas, reaberturas e provas) e 12 falsos. Homologação Alfa/Beta tem a mesma combinação. Isto é estado de rollout, não prova de funcionamento dos fluxos.
- Cloudflare: `app.klasse.ao` está associado ao Worker `klasse-app`, ambiente `production`, domínio activo. A deployment 100% activa (ID `38f30cc7-a1ce-4553-be1a-1d199cb2a3fc`, versão `3979ee95-4c30-4f3e-8578-e1cd56777e06`) declara `GitHub main eae9db4b4b016efe1b0cf06ba02579451b29e4eb`, criada em 14/12 00:15 UTC.
- A RPC `public.klasse_pedagogical_structure_page_v1` existe em produção e homologação com assinatura e `md5(pg_get_functiondef(...))` iguais (`5f85dba9262cb4718586cd7e916a37b0`), owner `klasse_curriculum_writer`, `SECURITY DEFINER`, ACL de execução para `authenticated` e `search_path` vazio em ambas. Esta leitura de metadados não substitui a auditoria completa de corpos, dependências e grants.
- Não foram obtidas sessões JWT reais de DG/DP ou actor negativo. O workflow da PR #678 foi executado em `pull_request`; o job de deploy Cloudflare ficou `skipped`. Nenhum gate, grant, migration, dado ou deployment de produção foi alterado por esta branch.

## 3. Quadro mestre de execução

Marcar cada item somente com SHA, contrato instalado, ambiente, teste e resultado. Estados: **A** = aberto; **C** = código confirmado; **H** = homologado com JWT real; **P** = produção instalada/activada e verificada; **X** = exclusão legítima documentada. Nenhuma linha está P na baseline apenas por inferência a partir dos gates. Dono da execução: esta branch; actualização do quadro no mesmo commit da respectiva evidência. Uma única PR de conclusão, sem abrir outra frente de paridade.

### P0 — congelar o inventário e a verdade operacional
- [ ] P0.1 Confirmar SHA servido e deployment Cloudflare, catálogos de homologação/produção, gates por escola, perfis e RPCs efectivamente instalados. Registar versão/owner/ACL/policies/grants/hash dos corpos e dependências; comparar com main. Identificar candidatos já instalados e supersedidos. Não reaplicar.
- [ ] P0.2 Construir inventário de cada href, botão, modal, acção, leitor, escritor e capability da DG. Usar `sidebarNav.ts`, `director-routes.ts`, `direccao/page.tsx`, layouts e consumidores. Classificar académico, misto ou reservado; não deixar destinos sem classificação. Mapear query params, deep links, back/forward, escopo de escola/polo/ano e estados. Conservar condicionais sazonais da virada.
  - Evidência parcial em `2d9b3781e262f4eb6af6ce876b48417196f19e33`: varredura estática de 68 hrefs no menu `operacoes`; `/operacoes/classes` e detalhe UUID passaram a ser suportados. Ver inventário na secção 7 para o incremento seguinte.
- [ ] P0.3 Obter sessões reais de teste DG/DP e actor negativo em homologação isolada (duas escolas, dois polos, dados sintéticos com turma, docentes, alunos, notas e períodos). Sem credenciais no repo, sem criar dados fictícios em produção; se não existir ambiente/actor autorizado, registar bloqueio explícito, não marcar H.

### P1 — experiência visual e navegação

| ID | Área | Reutilização e aceitação | Baseline |
|---|---|---|---|
| UX-01 | Shell | AppShell, Sidebar, Topbar; mesmos grupos, ícones, colapso, active state, pesquisa, notificações/aprovações e drawer mobile; sem itens financeiros/administrativos indevidos. | C, H pendente |
| UX-02 | Pesquisa | Mesmo Command Center/BalcaoWorkspace, dossier, filtros e retorno à lista; nomes, nº de aluno, turmas, professores e acções académicas conforme autorização real; nenhum dado sensível ou financeiro fora do escopo. | C parcial, students gate off |
| UX-03 | Dashboard | Inventariar a composição real do DG (EscolaAdminDashboardContent / OperacoesPainelHub) contra PedagogicalDashboardPresentation. Mesma ordem, tamanhos, espaçamentos, breakpoints, títulos de rotina, loading, erros e acções nas secções equivalentes; reutilizar slots/componentes existentes, não copiar JSX nem enviar snapshot financeiro ao DP. | C parcial |
| UX-04 | Cartões e modais | EstadoVitalBanner, métricas académicas e DashboardMetricDialogCard, acompanhamento diário, GradeProgressCard, OperationalFocusSection, QuickActionsSection e aprovações. Cada cartão abre o mesmo componente/modal correspondente; comparar campos, filtros, lista, acções, detalhe, fechar/retorno, teclado, foco. Não aceitar card estático como equivalente. | C parcial |
| UX-05 | Listagens e editores | Mesma UX de alunos, professores, turmas, horários, notas, provas, currículo, frequência, calendário, fechos e documentos. Paginação e pesquisa reais; edição inline/modal/drawer existentes; sem modais aninhados, sem IDs técnicos ou texto de compliance. | A: comprovar por rota |
| UX-06 | Comparação autenticada | Capturas DG/DP lado a lado em 1440/1280/1024/768/390px, light/dark onde suportado, 100/125/150% zoom; todos os botões autorizados abertos e concluídos. Justificar cada diferença por conteúdo/competência, não layout acidental. | A |

### P2 — 12 domínios bloqueados na produção (um gate de cada vez)

Todos os estados abaixo são A para homologação e activação; a presença de código/candidato não implica instalação. Prefixo dos gates: `pedagogical_`; sufixo: `_enabled`. Reutilizar `supabase/ops/candidates/` e suites existentes, inventariar dependências e aprovações antes de executar. Não aplicar a lista como script.

| ID | Gate desligado | Contrato de conclusão / percurso real |
|---|---|---|
| D01 | students | Listar/pesquisar aluno por nome e número, classe/turno/turma/ano; abrir dossier/Balcão académico, resultados e histórico autorizado. Atestação de privacidade, leitores privados, paginação, resultados individuais, sessão e polo; raw PII/financeiro negados. |
| D02 | attendance | Acompanhamento diário por disciplina e turma elegível, faltas, alunos sem presença registada, consulta e operação autorizada de frequência, fecho e critérios; não inventar presenças. |
| D03 | lessons | Ver integralmente planos de aula, conteúdo/anexos autorizados, aprovar/rejeitar com motivo, concorrência, histórico e reflexo no professor. |
| D04 | reports | Mapa de Aproveitamento, filtros de ano/turma/classe, dados e exportação estritamente académicos, consistência de resultados e escopo. |
| D05 | calendar_read | Agenda escolar e calendário de avaliações, trimestre/ano/eventos MED, sem informação indevida. |
| D06 | calendar_manage | Criar/editar eventos e configuração académica permitida; preservar calendário oficial, conflitos, histórico, janelas e escopo. |
| D07 | preferences | Configuração de avaliação, frequência/limite de faltas/carga corrigida, períodos e componentes; preservação de resultados encerrados e CAS. |
| D08 | teacher_workload | Consultar/editar carga lectiva e disponibilidade no mesmo fluxo de professor; alterações não eliminam atribuições/notas/frequências. |
| D09 | teacher_regimes | Regimes e monodocência/pluridocência, atribuição/revisão por turma; invariantes curriculares e históricos preservados. |
| D10 | exam_authoring | Criar, editar, rever, publicar/distribuir/imprimir provas e consultar progresso; integridade cotação, ano/polo, estados e segregação de aprovações conforme contrato. |
| D11 | academic_documents | Documentos oficiais MED, pautas/boletins/certificados autorizados; emissão, reprocessamento/cancelamento quando aplicável, PDF/ZIP autenticado, hash, auditoria, revogação e Storage sem URL bearer/listagem indevida. Não abrir documentos fiscais ou com dados financeiros. |
| D12 | academic_close | Cockpit/sanidade, fecho trimestral completo e cadeia anual real (pré-condições, execução, snapshots, histórico, falhas, retry e idempotência, recuperação, concorrência); motivo/auditoria e sem sobrepor resultados oficiais. |

Ordem proposta: primeiro fronteiras de privacidade e leitura (D01), depois D02–D09 respeitando dependências, D10, D11 e D12. Rever ordem real pelos preflights; não activar dependent gates se a cadeia estiver incompleta.

### P3 — destinos académicos ausentes ou apenas parcialmente cobertos

Caminhos abaixo relativos a `/escola/[id]`, conforme DG em `sidebarNav.ts` e `directorRouteAlias` da main. Implementação por composição dos workspaces actuais; não criar alias amplo nem duplicar regra/writer. Cada linha A até auditoria funcional, mesmo quando há candidato.

| ID | Destino DG | Lacuna/aceitação |
|---|---|---|
| M01 | /operacoes/classes | Alias, lista e detalhe agora reutilizam `ClassesListClient` e `ClasseDetailClient`; edição/criação estrutural, CAS, ano/polo e homologação ainda não estão fechados. |
| M02 | /operacoes/configuracoes/estrutura | Alias autónomo condicionado por canUsePedagogicalCourseInstallScope e competências. Instalação em rascunho no workspace curricular. Reutilizar catálogo oficial, associação MED/oferta atómica, rascunho e publicação/geração separadas. Confirmar flags e cobertura de todos os polos. |
| M03 | /operacoes/academico/arquivo | Alias existe com gate de disponibilidade. Validar arquivo inteiro, ano e consulta/download autenticado; reconciliar deep links e referências. |
| M04 | /operacoes/academico/reconciliacao-historica | Consulta paginada de históricos abertos do ano anterior com acesso ao dossier. Correcção e ratificação pendentes. |
| M05 | /operacoes/academico/reclassificacao-finalistas | Consulta de destinos pendentes condicionada à aprovação da vista e à activação da leitura. Decisão e arquivo pendentes. |
| M06 | /operacoes/academico/pendencias-pos-virada | Matrículas inactivas pendentes do ano anterior com turma, históricos abertos e acesso aos finalistas quando disponíveis. Faltam restantes matrículas sem destino e resolução. |
| M07 | /admin/operacoes-academicas/wizard | Fecho anual académico no editor partilhado apenas depois do fim do ano activo em Luanda. Sem abertura administrativa do ano seguinte. |
| M08 | /operacoes/documentos | Declarações com notas em lote pelo leitor e emissor de documentos oficiais. Declarações individuais e de frequência pendentes. |
| M09 | /operacoes/relatorios/mensal-escolar | O destino actual é financeiro. Identificar campos de interesse académico antes de desenhar uma projecção. |
| M10 | /operacoes/turmas/preparar e /operacoes/turmas/ocupacao | Alias e componentes existem; preparar próximo ano, pendentes, lista e ocupação: verificar instalação dos leitores/escritores, filtros, publicação e concorrência. |
| M11 | Integração de dados / exportações / configurações mistas / comunicações | Auditar todas as operações académicas (ex. histórico/pautas, exportações), separar as administrativas e financeiras. Documentar decisão de cada submenu; não ampliar escopo para obter paridade aparente. |

### P4 — regressões e autonomia nos 9 gates activos

Estes gates são verdadeiros no catálogo actual; ainda precisam de prova funcional, não de nova funcionalidade genérica.

| ID | Gate activo | Caso de aceitação |
|---|---|---|
| R01 | classes | Turma activa/pendente, criação/edição, detalhes, capacidade, filtros/paginação e contexto do ano/polo. |
| R02 | assignments | Atribuir docente elegível ou sem preferência/competência registada conforme regra aprovada; confirmar vínculo e matriz, sem suporte. |
| R03 | assignment_changes | Substituir/remover e director de turma, preservar histórico e impedir conflito real, concorrência e referências existentes. |
| R04 | timetables | Lista, abrir editor, selecção manual, quadro e primeira publicação. |
| R05 | timetable_sync | Sincronizar atribuições confirmadas, preservar versão publicada e rascunho de outro actor, evitar perda de tempos/salas. |
| R06 | timetable_editor | CAS, autosave, Guardar e aplicar, publicação explícita e recuperação; professor aparece no selector e publicação funciona sem DG. |
| R07 | grades | Gestão de notas, pauta oficial autorizada, filtros, zeros, escala, resultados e acompanhamento de conclusão. |
| R08 | reopening | Abrir pedido integral, aprovar/rejeitar com motivo; rejeitar aprovação stale; auditoria atómica. |
| R09 | exams | Revisão, conteúdo completo e decisão; conservar restrição quando autoria fechada. |

## 4. Backlog de segurança e contratos

- [ ] S01 Reconciliar manifesto `pedagogical_rollout_manifest.json`, `pedagogical_privacy_rollout_manifest.json`, `pedagogical_full_academic_profile.sql`, `pedagogical_academic_capability_contract.sql`, `backend-contract.server.ts`, gates e autoridades instaladas. Registar artefacto/hash, ACL, owner, pré-condição, approval ID quando exigido, versão de migração incremental, evidência H e P. Não instalar manifesto antigo às cegas.
- [ ] S02 Validar fronteiras de privacidade (private_read, raw_read_and_artifact_boundary, sensitive_views, student_results), consultas directas, RPCs, views, API, Storage e Realtime. Actor deriva da sessão; escola, polo, ano, turma e competência; sessão revogada/rotacionada recusa imediatamente; não enviar payload financeiro, PII não autorizada ou identificadores de outro tenant. Usar candidatos já existentes, corrigir apenas diferenças comprovadas.
- [ ] S03 Confirmar cadeias de documentos/agenda, arquivo, estrutura/oferta, filas e fechos: `pedagogical_document_*`, `pedagogical_agenda_contract`, `pedagogical_archive_*`, `pedagogical_class_*`, `pedagogical_course_install_*`, `pedagogical_closure_*`, `pedagogical_remaining_domain_writers` e `pedagogical_exam_authoring_and_preferences`. Verificar approvals e hashes exactos (c667, 0667, d667, f667, f867 e demais relevantes); não tratar aprovação de um delta como aprovação de outro.
- [ ] S04 Confirmar guard curricular e candidato teacher_assignment_autonomy; ausência de filtro obrigatório de preferência não elimina vínculo, escola/polo, currículo, conflitos, suspensão, CAS ou regime. Confirmar os editores e fluxo de publicação no catálogo alojado.
- [ ] S05 Reavaliar backlog P0 de `docs/qa/pedagogical-dashboard-production-backlog-20261213.md`: identidade correcta em get_teacher_compliance_status, get_users_by_role (notification_recipient_scope), idempotência atómica de notas (professor_grade_atomic_idempotency se disponível na base actual; verificar localização), evento isolado current_tenant_escola_id. Correlacionar logs com actor, não alargar grants ou confundir erros com OK. Sem novos findings inventados: confirmar catálogo e consumidores.
- [ ] S06 Testar perfis DG, Secretaria, Professor, Aluno, Financeiro e Super Admin contra regressões. DP não recebe operações financeiras, fiscais, atribuição de cargos, admin global, gestão de assinaturas ou decisões administrativas não académicas. Identidade e delegação continuam no KLASSE ID. Testar acessos negativos directos, não apenas ausência de menu.

## 5. Protocolo de evidência e promoção

1. Executar o inventário da P0 e abrir a matriz de casos por domínio antes de alterar funções. Por linha registar baseline, UI canónica (ficheiro), endpoint/RPC e contrato, autorização instalada, dados de teste, esperado/actual, SHA, logs/ID de CI, ambiente e estado A/C/H/P/X. Cada exclusão X deve identificar a razão de domínio e o fluxo legítimo de encaminhamento.
2. Trabalhar nesta branch em incrementos pequenos, actualizar o quadro mestre aqui, sem reimplementar módulos já entregues. Ler AGENTS.md, Graciosidade e P0_CHECKLIST. Para alterações SQL/RLS sujeitas a approval, preparar diff exacto e obter commit APPROVE; sem replay histórico, sem force push, sem manipular dados reais, sem bypass.
3. Executar PostgreSQL 17 descartável e as suites `supabase/ops/tests/run_pedagogical_*.sh` pertinentes, CI com GoTrue/PostgREST e Storage reais, concorrência/idempotência, unitários, typecheck, lint, build, performance e regressões. Distinguir fixture/double de writer real. Em ambiente alojado, instalar somente incrementos reconciliados e aprovados; cada gate isolado, testar com JWT real antes de activar.
4. Provar ambos os portais visualmente e operacionalmente, todas as linhas UX/D/M/R/S. Medir p95 e número de requests sem N+1, sem novos serviços/polling/Realtime; preservar o orçamento existente. Não esconder falhas como zeros ou OK.
5. GO somente quando todos os itens académicos exigidos estiverem H, CI integral aprovado no HEAD exacto, exclusions X aceites e zero blockers; plano de rollback/revogação e release coordenados autorizados. Depois da promoção, registar SHA e versão Cloudflare, migrações/contratos, gates efectivos por escola e smoke autenticado com dados permitidos. Somente então marcar P e declarar paridade integral. Se algum passo falhar, conservar o item aberto e identificar exactamente a próxima acção; não anunciar concluído.

## 6. Referências e limites desta intervenção

- `docs/security/pedagogical-full-academic-access-667.md`, `docs/qa/pedagogical-dashboard-production-backlog-20261213.md`, `docs/qa/pedagogical-{structure,class-plan,course-offering,documents-agenda,archive}-status-*.md` e manifestos: histórico de decisões e testes; reconciliar com catálogo actual, não sobrescrever nem interpretar notas antigas como estado actual.
- O commit `e439bfd96` estabelece o contrato/handoff; `2d9b3781e` implementa somente a rota académica Classes. Reutiliza os leitores paginados existentes e exige `classes.read` + `curriculum.read`; a RPC instalada é a mesma em produção/homologação. Nenhuma mudança de schema, gate, grant, dado ou deploy foi feita.
- CI no SHA `2d9b3781e262f4eb6af6ce876b48417196f19e33`: 10 workflows concluídos em sucesso, incluindo suíte unitária completa, contratos pedagógicos PostgreSQL 17, integridade de rotas e builds das quatro aplicações. O job `deploy` de Cloudflare foi `skipped` por ser uma PR. A captura visual geral passou, mas não é comparação autenticada DG/DP.
- Próximas acções: obter sessões homologadas DG/DP/actor negativo; completar edição estrutural de M01 com CAS; fechar inventário dos destinos M02/M04–M09 e reconciliar os restantes contratos antes de qualquer activação.

### Registo de evolução (preencher no mesmo commit de evidência)

| ID | SHA/ficheiro | Contrato/ambiente | Evidência / resultado | Estado | Bloqueio / próxima acção |
|---|---|---|---|---|---|
| BASE | eae9db4b4 | main + catálogos prod/homologação + Cloudflare | #667/#676 merged; 9/12 gates por escola; `app.klasse.ao` servido pelo Worker em `eae9db4`; RPC de catálogo idêntica nas duas bases | C parcial | inventário integral de artefactos/permissões e sessões JWT reais |
| M01 | 2d9b3781e · `director-routes.ts`, `direccao/page.tsx`, `middleware.ts` | PR #678, produção intocada | Lista/detalhe Classes via leitores canónicos; capabilities exactas e UUID; 10/10 workflows success no SHA; p95 alvo de grelha <300ms, não medido em homologação | C parcial | editor/criação/CAS, anos/polos, teste JWT real e comparação de ecrãs |

## 7. Inventário de navegação da PR #678

Base `a887ac737`. Em `apps/web/src/lib/sidebarNav.ts`, linhas 59–228, há 80 referências e 68 destinos distintos após remover repetições de grupo e filho. O prefixo é `/escola/[escolaId]`. A última coluna identifica a área de `director-routes.ts` ou a fronteira que continua fechada. A classificação é estática e não atribui H, P ou X. Botões internos, modais, exportações e permissões efectivas continuam em P0.2.

| Destino | Âmbito | Área ou decisão |
|---|---|---|
| `/operacoes/dashboard` | Misto | Dashboard académico em /admin/dashboard |
| `/operacoes/alunos` | Académico | alunos |
| `/operacoes/admissoes` | Misto | Secretaria · matrícula e cobrança |
| `/operacoes/admissoes/nova` | Misto | Secretaria · matrícula e cobrança |
| `/operacoes/rematricula` | Misto | Secretaria · matrícula e cobrança |
| `/operacoes/rematricula/janelas` | Misto | Secretaria · matrícula e cobrança |
| `/operacoes/rematricula/reconciliacao` | Misto | Secretaria · matrícula e cobrança |
| `/operacoes/turmas` | Académico | turmas |
| `/operacoes/turmas/preparar` | Académico | preparar-turmas |
| `/operacoes/turmas?status=pendente` | Académico | turmas |
| `/operacoes/turmas/ocupacao` | Académico | ocupacao |
| `/operacoes/classes` | Académico | classes |
| `/operacoes/professores` | Académico | professores |
| `/operacoes/funcionarios` | Reservado | Administração |
| `/operacoes/acesso-alunos` | Reservado | Administração |
| `/operacoes/academico` | Académico | visao-academica |
| `/operacoes/notas` | Académico | notas |
| `/operacoes/academico/arquivo` | Académico | arquivo |
| `/operacoes/academico/calendario-avaliacoes` | Académico | calendario-avaliacoes |
| `/operacoes/academico/pendencias-pos-virada` | Misto | pos-virada · parcial |
| `/operacoes/academico/reconciliacao-historica` | Académico | historicos · parcial |
| `/operacoes/academico/reclassificacao-finalistas` | Académico | finalistas · parcial |
| `/operacoes/academico/fechamento-academico` | Académico | fechos |
| `/operacoes/academico/fechamento-academico/cockpit` | Académico | fechos-cockpit |
| `/operacoes/academico/sanidade` | Académico | fechos-sanidade |
| `/operacoes/calendario` | Académico | calendario |
| `/operacoes/horarios/quadro` | Académico | horarios |
| `/operacoes/documentos` | Misto | declaracoes · parcial |
| `/operacoes/documentos-oficiais` | Académico | documentos |
| `/operacoes/provas` | Académico | provas |
| `/operacoes/fecho-diario` | Reservado | Financeiro |
| `/operacoes/financeiro` | Reservado | Financeiro |
| `/operacoes/radar` | Reservado | Financeiro |
| `/operacoes/financeiro/recebimentos` | Reservado | Financeiro |
| `/operacoes/financeiro/conciliacao` | Reservado | Financeiro |
| `/operacoes/financeiro/cobrancas` | Reservado | Financeiro |
| `/operacoes/financeiro/tabelas-mensalidade` | Reservado | Financeiro |
| `/operacoes/financeiro/fiscal` | Reservado | Financeiro |
| `/operacoes/financeiro/relatorios` | Reservado | Financeiro |
| `/operacoes/comunicacao/sms` | Reservado | Administração |
| `/operacoes/avisos` | Misto | M11 · sem projecção isolada |
| `/operacoes/alertas` | Misto | M11 · sem projecção isolada |
| `/operacoes/avisos/novo` | Misto | M11 · sem projecção isolada |
| `/operacoes/comunicacao` | Misto | M11 · sem projecção isolada |
| `/operacoes/comunicacao/whatsapp` | Reservado | Administração |
| `/operacoes/configuracoes/comunicacao` | Reservado | Administração |
| `/operacoes/relatorios` | Reservado | Administração |
| `/operacoes/relatorios/mapa-aproveitamento` | Académico | relatorios |
| `/operacoes/relatorios/mensal-escolar` | Financeiro | M09 |
| `/operacoes/relatorios/propinas` | Reservado | Financeiro |
| `/operacoes/importacoes` | Misto | M11 · sem projecção isolada |
| `/operacoes/migracao/alunos` | Misto | M11 · sem projecção isolada |
| `/operacoes/migracao/historico` | Misto | M11 · sem projecção isolada |
| `/operacoes/migracao/pautas` | Misto | M11 · sem projecção isolada |
| `/operacoes/exportacoes` | Misto | exportacoes · parcial |
| `/operacoes/configuracoes` | Misto | M11 · sem projecção isolada |
| `/operacoes/configuracoes/estrutura` | Académico | oferta |
| `/operacoes/configuracoes/identidade` | Reservado | Administração |
| `/operacoes/configuracoes/calendario` | Académico | configuracao-calendario |
| `/operacoes/configuracoes/avaliacao` | Académico | avaliacao |
| `/operacoes/configuracoes/turmas` | Académico | curriculo |
| `/operacoes/configuracoes/financeiro` | Reservado | Financeiro |
| `/operacoes/configuracoes/assinatura` | Reservado | Administração |
| `/operacoes/configuracoes/fluxos` | Misto | M11 · sem projecção isolada |
| `/operacoes/configuracoes/excecoes` | Misto | M11 · sem projecção isolada |
| `/operacoes/configuracoes/sistema` | Reservado | Administração |
| `/operacoes/configuracoes/avancado` | Reservado | Administração |
| `/admin/operacoes-academicas/wizard` | Misto | virada · parcial |

### Evidência por percurso

- M01. O detalhe passa a consultar o ano activo único e o currículo publicado da classe por escola com a sessão RLS. O leitor de disciplinas recebe `published_year_id`, `curso_id` e `classe_id` com páginas de 50. O cliente verifica classe, curso, versão e estado. Confirmar com JWT o acesso delegado, que em `api/escolas/[id]/disciplinas/route.ts` exige `classes.create` quando o actor não gere recursos. O atalho de gestão abre o currículo apenas com gestão autorizada e a flag de definições. Faltam CAS, polo e comparação DG/DP.
- M02. A página de oferta usa `CurriculumConfigurationWorkspace` em modo de instalação com `OfficialCourseInstall`. Verificar RPC `klasse_pedagogical_course_install_allowed_v1`, ano, catálogo, repetição da instalação e ausência de publicação automática. O menu exige a mesma disponibilidade que a página.
- M03. `AcademicArchiveHub` lê `/api/secretaria/school-sessions` e reduz os atalhos em modo académico. Confirmar downloads e referências de anos anteriores.
- M04. A rota de reconciliação usa `BALCAO_HISTORIC_OPERATOR_ROLES` e decisão por vínculo exacto. A lista não inclui DP. Separar leitura dos actos de fecho e excepção.
- M05. A API `/api/secretaria/operacoes-academicas/reclassificacao-finalistas` não lista DP nos papéis. Validar autoridade sobre resultados e ano anterior antes de expor o editor.
- M06. `CentroPendenciasPosViradaClient` usa `pos-virada`, `pos-virada/pagamentos` e `ModalPagamentoRapido`. A resposta académica precisa de excluir cobranças na origem.
- M07. `ViradaWizard` consulta `virada/health` e lê e escreve em `virada/wizard`. Verificar simulação e decisão final separadamente durante a janela elegível.
- M08. `SecretariaDocumentosWorkspace` inclui emissão e fila de aprovações. Separar tipos de declaração e decisões de cobrança antes de reutilizar o ecrã.
- M09. `RelatorioMensalidadesClient` carrega `/api/financeiro/relatorios/escolar/full` com propinas. O relatório académico disponível é o Mapa de Aproveitamento.
- M10. Lista, pendentes, preparação e ocupação têm rotas próprias. Verificar ano, polo, paginação, capacidade e preparação sem publicação.
- M11. Manter histórico e pautas separados dos importadores administrativos. Antes de dar acesso, delimitar campos de exportação, destinatários de avisos e autoria das decisões de matrícula.

### P0.3 em homologação alojada

Consulta agregada em `hjmcxqchhqrjxdwrootk` em 14/12/2026 UTC. Seis utilizadores, zero com início de sessão anterior. Alfa tem admin_financeiro, admin_escola, secretaria, professor e aluno. Beta tem admin_financeiro. Não há vínculo director pedagógico, polos, turmas ou notas. Falta provisionar o cenário sintético e obter sessões de DG, DP e controlo negativo. Nenhum resultado de CI substitui estes percursos. Medir p95 das grelhas abaixo de 300 ms e comparar os mesmos registos nos dois portais.

### Matriz JWT isolada · implementação 90d429747

A suite `pedagogical_documents_agenda_http.py` usa GoTrue, PostgREST e Storage descartáveis. O controlo sem vínculo recebe a mesma escola no token. Espera-se autoridade nula para ele, competência financeira apenas na DG entre os directores, rejeição 42501 de ambos os controlos na RPC exclusiva do DP, duas páginas sem a turma do outro polo e sessão DG válida após revogar a do DP. O resultado deve ser lido na execução do SHA da PR. A fixture reduzida não comprova as páginas Next.js, o PDF completo ou a virada anual alojada.

## 8. Transição académica e documentos · base c6713255

A projecção de navegação e a página validam cada área separadamente. A autoridade deriva da sessão. A revisão exige privacidade e consulta de alunos atestadas, classes, notas e ano anterior concluído. O fecho anual valida também o ano no POST. A preparação administrativa, pagamentos e reclassificação definitiva continuam nos fluxos originais.

M11 cobre apenas os lotes académicos recentes disponíveis ao utilizador, com descarga autenticada e sem reprocessamento ou cancelamento nesta vista. Não habilita exportação geral de alunos, importações ou comunicações. M08 usa boletim_trimestral com período explícito. A disponibilidade dos leitores, emissor, fila anual e Storage requer confirmação alojada. M05 mantém KLASSE_PEDAGOGICAL_FINALISTS_READ_ENABLED desligado até aprovação, instalação e validação da vista.

Validar com DG, DP e actor sem vínculo, incluindo tentativa noutra escola e polo, data limite em Luanda, ano futuro, dois anos activos, acesso por URL, trimestre de outro ano e revogação. Meta p95 das listas inferior a 300 ms. Sem instalação ou replay por esta alteração.

Em 7e75c40c6, o CI validou os contratos dirigidos e PostgreSQL 17 em ambiente descartável. O incremento seguinte separa a lista de decisões pendentes dos históricos em aberto. A decisão de matrícula não é inferida de dívida ou de ausência de informação. O fecho anual passa a exigir motivo no formulário e no POST pedagógico. Antes de activar D12, reconciliar também a janela anual no escritor SQL e na repetição do pedido. Rascunhos de pautas não se aplicam a declarações nem a certificados.


## 9. Composição do dashboard e auditoria comparativa · 14/12/2026

Base funcional: 92d42ade7. Incremento exclusivamente UI/QA (sem SQL, grants, flags ou dados). A comparação anterior do harness era insuficiente: ambos os cargos montavam PedagogicalDashboardPresentation. O harness passa a montar EscolaAdminDashboardContent em mode=operacoes para DG e PedagogicalDashboardPresentation para DP, com o mesmo ano, estado académico e valores sintéticos. São componentes reais com respostas simuladas, não a aplicação Next.js autenticada.

### Composição consolidada
- OperationsDashboardAcademicSections é a composição partilhada após acompanhamento diário: conclusão de notas, acções rápidas e visão geral académica. AcademicDashboardMetrics é a única grelha académica para os dois contextos, na ordem Alunos, Turmas, Professores, Registos de notas. O DG deixa de misturar propinas nessa grelha; os dois indicadores financeiros permanecem numa secção própria, sem alterar a consulta financeira existente. DG usa os quatro campos já devolvidos pelo leitor canónico klasse_dashboard_core_v1; DP conserva pedagogical_dashboard_v1 e os links condicionados pelas competências. Valor ausente/inválido nunca é convertido em zero na grelha académica.
- GradeProgressCard abre sob demanda a mesma consulta de conclusão nos dois portais, com ano/trimestre/turma/disciplina preservados no link de gestão de notas e destino próprio do cargo. Sem leitura nova ao montar a página; apenas quando o modal é aberto. Não altera o guard ou escritor de notas.
- Foco da operação anuncia a abertura e devolve o foco ao botão exacto. DashboardMetricDialogCard preserva o opener antes de abrir o PortalSheet. Nenhum componente novo de modal, novo fetch automático, canal, tabela ou serviço.
- Mantêm-se diferenças legítimas: DG conserva propinas, fecho de expediente, recebimentos, gráficos mistos, gestão de preços, avisos e feed operacional; DP não recebe o snapshot financeiro nem monta esses módulos. O Foco apresenta dados conforme o escopo (snapshot institucional no DG; itens académicos autorizados no DP), e o DG conserva o link de ferramentas avançadas do horário. A diferença de conteúdo não significa diferença de shell.

### Matriz de diálogos do dashboard

| Diálogo | Componente canónico | DG e DP · Chromium 1440 / 390 |
|---|---|---|
| Evento de hoje | EstadoVitalBanner / PortalSheet | 4/4 |
| Aulas por confirmar | OperacoesPainelHub / AulasOperacionaisPanel | 4/4 |
| Planos por rever | OperacoesPainelHub / PlanosAulaReviewPanel | 4/4 |
| Reabertura de notas | OperacoesPainelHub / NotasReaberturaPanel | 4/4 |
| Foco da operação | OperacoesPainelHub / OperationalFocusSection | 4/4 |
| Conclusão das notas | GradeProgressCard / GradeProgressPanel | 4/4 |
| Quadro de horários | QuickActionsSection / DirectorTimetableModalWorkspace | 4/4 |
| Central de provas | QuickActionsSection / ProvasModal | 4/4 |
| Alunos | AcademicDashboardMetrics / DashboardMetricDialogCard | 4/4 |
| Turmas | AcademicDashboardMetrics / DashboardMetricDialogCard | 4/4 |
| Professores | AcademicDashboardMetrics / DashboardMetricDialogCard | 4/4 |
| Registos de notas | AcademicDashboardMetrics / DashboardMetricDialogCard | 4/4 |

Resultado da execução local: 48/48 diálogos abriram com corpo esperado, exactamente um diálogo, larguras equivalentes do contentor do diálogo entre cargos, sem overflow horizontal do dashboard ou diálogo, fecharam com Escape e devolveram o foco ao trigger; zero pageerrors. Primeira execução identificou retorno de foco em Foco da operação e alguns indicadores; repetição após correcção e espera pelo ciclo de fecho do Radix aprovou todos. 52 capturas (4 dashboards e 48 diálogos) e results.json, gerados em /tmp/klasse-678-dashboard-audit/final. Teste reproduzível apps/web/scripts/visual/pedagogical-dashboard-parity.mjs; workflow portal-visual-fixtures passa a executá-lo e gerar também index.html com pares de capturas. Não fazer commit de PNGs de execução. Comando: iniciar Vite com apps/web/visual-harness/pedagogical-parity/vite.config.mjs em 127.0.0.1:4178, depois executar o script da raiz com PLAYWRIGHT_MODULE apontando para Playwright instalado.

Unitários dirigidos: 31/31 após correcção de foco. Typecheck integral anterior às duas pequenas correcções de foco/script: exit 0. CI do novo SHA ainda necessário. Não é pixel diff nem revisão humana de cada captura; o teste compara presença, conteúdo representativo, geometria do contentor, ordem dos quatro indicadores, ausência de superfícies financeiras no DP e ciclo de abertura/fecho. Não executou todos os formulários de edição, decisões, detalhe interno ou publicação. A topbar/central de aprovações e os diálogos internos dos menus não foram exercitados por este teste. Vite acusou aviso de scan do módulo server-only, mas todos os caminhos de abertura acima correram sem pageerrors; isto não substitui Next.js real.

UX-03 e UX-04: código e comparação sintética concluídos no âmbito dos 12 diálogos do dashboard; H/P continuam pendentes. UX-01/02/05/06 e P0.3: concluir sessões JWT alojadas, comparação integral (larguras/zoom/temas restantes), acções reais e validação dos modais de cada menu. Gates de produção permanecem como na auditoria anterior até homologação. Não declarar paridade integral, nem promover automaticamente por esta evidência.

## 10. Correcção da infraestrutura da comparação visual · 14/12/2026

CI do commit 42a77bcbd, workflow 49249268707, job 151514927742: timeout de 45s à espera de Visão geral académica; results.json original não registou pageerrors, e o log da segunda instância Vite não foi publicado. Não é evidência de uma regressão funcional do portal, nem prova conclusiva da causa exacta no runner.

Reprodução local com Vite 6.4.0 e Playwright 1.57.0 (mesmas versões do CI): com cache deliberadamente não gravável, Vite emitiu EACCES e HTTP 504 para módulos React, página em branco e timeout no mesmo heading. O fallback original /private/tmp é específico do macOS e não é portável para Linux. Com cache nova gravável, uma segunda execução abriu seis modais, mas a optimização tardia de dependências dos horários recarregou a página, com erro Invalid hook call. Isto também foi reproduzido localmente, não inferido do log do CI.

Correcção restrita à infraestrutura de testes: cache em os.tmpdir() ou caminho explícito KLASSE_PEDAGOGICAL_VITE_CACHE_DIR (runner.temp no CI), validação de escrita na inicialização, pré-optimização explícita das dependências observadas no dashboard e modais para impedir nova descoberta/reload durante a execução; verificação HTTP da entrada transformada e diagnóstico de consola, HTTP, pedidos falhados, captura de falha e log da instância Vite. Sem mudanças nos componentes, timeouts das asserções, asserções de paridade ou fronteiras de segurança. Sem alteração de SQL, RLS, flags ou produção.

Repetição local com cache nova, TMPDIR ausente, Vite 6.4.0 e Playwright 1.57.0: exit 0, 48/48 diálogos nos 4 cenários DG/DP desktop/mobile, zero pageerrors e diagnósticos de consola/rede vazios; evidência local em /tmp/klasse-678-cache-stable-dir (referência ao directório de resultados). O gate do GitHub Actions no novo SHA continua obrigatório. Homologação com sessões reais permanece pendente.


## 11. Reconciliação das configurações académicas · 14/12/2026

Produção e homologação: o catálogo confirmou o resolver de autoridade com hash 78afd245f4472f32147d59532f51ee4d, preferências ainda no baseline 444e9a1557d2035afb51eee1f07141ec, ausência do helper has_academic_capability, escritor/probe de calendário escolar, leitor/escritor de agenda, reserva de fecho e escritor de documentos. Carga lectiva/regimes já têm escritores instalados; não reaplicar o candidato inteiro. Os gates permanecem fechados enquanto a cadeia não for homologada.

A estação remota ficou offline após a primeira correcção local; reconstrução pelo GitHub a partir da alteração documentada, sem afirmar recuperação dos ficheiros locais. Merge de main 3b3ecca7e na branch, preservando correcção do login e deep link exacto da classe. O candidato de preferências conserva assinatura/owner/ACL e valida o papel institucional exacto sem fallback para vínculo administrativo residual; revalida a competência após lock e exige todos os polos activos (incluindo vazios) e turmas activas quando o controlo de polos é obrigatório. Testes adicionais cobrem polo parcial, turma fora do escopo, escopo total e gate desligado com vínculo legado. Nenhuma mudança em políticas RLS, nenhum novo escritor, nenhuma alteração de dados ou gates alojados.

As três suites descartáveis calendar_settings, operations e full_writers tinham passado antes da última alteração de escopo; primeira correcção de polo também passou localmente. O delta reconstruído requer CI novo; a suite full_writers passa a ser obrigatória no workflow consolidado. Não declarar aprovação do novo HEAD até os resultados reais. Nenhum replay em ambiente alojado. A instalação e activação exigem preflights e homologação autenticada por domínio, não o perfil integral sem gates. A agenda, calendário de avaliações e configuração escolar têm escritores distintos, com contratos próprios. O NO-GO de promoção continua enquanto faltarem contratos e provas de escopo.

### 11.1 Correcção do CI da reconciliação

No SHA 11df3a326, os workflows 49263336362 e 49263336571 falharam antes das asserções: delimitadores SQL duplos foram reduzidos a um único cifrão durante a substituição de texto JavaScript. Corrigidos todos os cinco delimitadores das asserções e os dois do helper, preservando integralmente as asserções. A preparação HTTP remove exclusivamente o novo helper simulado e as duas declarações de tabelas de polo da fixture PG17, porque já instala as tabelas e os helpers canónicos mais abaixo; exige exactamente uma correspondência por declaração. Nenhum teste removido e nenhuma mudança no candidato SQL ou em políticas. O workflow Balcao Nice-to-have Regression falhou ao instalar Chromium por HTTP 403 do repositório Microsoft; repetir no novo HEAD e diagnosticar separadamente se persistir. Sem aplicação de SQL alojado ou replay histórico. Novo CI obrigatório.


### 11.2 Reconciliação das fixtures partilhadas e verificação do guard de fecho

CI d5dba33f3: 21/22 workflows concluídos com sucesso; signed-JWT, Balcao Nice-to-have, visual e unitários aprovados. O job 151566165614 de PostgreSQL 17 passou as preferências (incluindo o novo escopo de polo) e falhou em run_pedagogical_archive.sh ao criar novamente escola_polos. As duas tabelas partilhadas já são criadas pela fixture full_writers; os seus dados de teste são revertidos por ROLLBACK. A suite de arquivo passa a exigir as tabelas existentes vazias e inserir com lista explícita de colunas (a ordem física de escola_user_polos difere). Mantém as tabelas restantes, as funções canónicas de polo e todas as asserções de arquivo/Storage/revogação. Sem IF NOT EXISTS, DROP ou limpeza que mascare drift.

O runner de integridade de fecho reproduz deliberadamente a vulnerabilidade e662 **antes** de instalar o fence, e exige falha com os dois estados forjados. O mesmo job confirmou PASS de contenção (reserva, progressão, DONE, steps directos negados e caminho legado preservado) e PASS da fila confiável (escopo, escritor de máquina, exclusão concorrente, trimestre, ordenação anual e replay parcial negado). Tornada explícita a natureza esperada da falha e exigida também a mensagem de excepção exacta. Nenhum guard, política, candidato SQL ou asserção de autorização alterado.

Catálogo alojado consultado em 14/12/2026: homologação contém o guard directo e dois triggers activos, mas não contém reserva/escritor confiável nem políticas pedagógicas de fila. Produção não contém esse guard, os triggers nem a cadeia confiável. Nenhuma escola tem pedagogical_academic_close_enabled activo nos dois ambientes. A prova descartável não autoriza activar fecho: falta homologação e instalação incremental de toda a cadeia, com os preflights e aprovações aplicáveis. Nenhuma aplicação alojada, nenhuma alteração de gate, nenhum replay histórico. Novo CI da reconciliação obrigatório.
