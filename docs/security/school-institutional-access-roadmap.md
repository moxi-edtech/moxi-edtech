# KLASSE — Evolução dos acessos institucionais (K12)

Estado: proposta de arquitectura; não altera permissões por si só.
Referência: PR #548 (cargos institucionais flexíveis). Caso motivador: Colégio Zinga.

## 1. Decisão de produto

Separar cargo institucional (texto escolhido pela escola), órgão/departamento, categoria de contacto, intenção de acesso e autorização efectiva. A lista de responsáveis do CRM/onboarding é informativa; nem o envio nem a aprovação do contacto cria contas, memberships ou permissões. A indicação de perfil não substitui a confirmação explícita por operador autorizado. Uma pessoa pode ser contacto sem ter conta. Não criar um portal por cargo: reutilizar Administração, Operações, Secretaria, Financeiro e Professor.

A fase 1 usa o JSON existente em onboarding_requests.utilizadores.contactos_primeiro_acesso: nome, email, telefone, funcao (categoria), cargo, departamento, perfil_sugerido. Preservar chaves legadas e não converter automaticamente a lista em utilizadores. Em caso de vários contactos de direcção, exigir escolha explícita do administrador inicial. O cargo livre nunca entra em guards, claims ou policies.

## 2. Matriz-alvo (a confirmar com cada instituição)

| Cargo | Portal existente | Acesso proposto | Não conceder por defeito |
|---|---|---|---|
| Director Geral | Administração | indicadores institucionais; administração se expressamente autorizada | Super Admin; operações financeiras não delegadas |
| Assessor | Administração | indicadores e relatórios de consulta, preferencialmente agregados | edição, exportação de dados pessoais, gestão de acessos |
| Director da Escola | Administração/Operações | gestão académica, coordenação de pessoal, relatórios | gestão financeira transaccional ou permissões globais não delegadas |
| Subdirector Pedagógico | Operações | turmas, currículo, horários, atribuição, revisão de provas, frequência, pautas e fechos autorizados | pagamentos, cobranças, utilizadores privilegiados |
| Chefe da Secretaria | Secretaria | supervisão de matrículas, documentos, transferências e atendimento | administração global; finanças sem delegação |
| Auxiliar administrativo | Secretaria | operações de balcão explicitamente autorizadas | decisões finais, alteração de notas, bolsas ou excepções sem autorização |
| Chefe de RH | Operações/Pessoal | cadastro de pessoal autorizado, carga e assiduidade docente | dados financeiros de alunos, notas, permissões de administração |
| Responsável financeiro (a confirmar) | Financeiro | cobranças, recebimentos, recibos, reconciliação, fecho segundo delegação | notas, decisões pedagógicas, alteração de acessos |

A posição hierárquica não implica herança automática de todas as permissões dos subordinados. A matriz não é uma atribuição de acessos aprovada. Confirmar competências do assessor, do director geral e titular da responsabilidade financeira.

## 3. Dívida técnica identificada na main (auditoria estática)

- apps/web/src/lib/roles.ts: papel diretor declarado; papéis exclusivos de pedagogia, consulta e RH ausentes.
- apps/web/src/lib/permissions.ts: normalizePapel converte diretor em admin_escola; getDefaultK12PortalPathForRole não contempla diretor explicitamente; admin_secretaria recebe ADMIN_PERMISSIONS. Secretaria inclui lançamento de notas e transferências.
- apps/web/src/lib/portalAccess.ts: listas de portal não incluem diretor explicitamente; administração/secretaria/financeiro utilizam papéis compostos. Auditar comportamento conjunto com normalização, middleware, helpers, API e RLS antes de alterar.
- apps/web/src/lib/crm/school-contacts.ts: categoria do contacto não equivale a papel de autorização.
- Confirmar caminhos reais, tipos de claims, policies e RPC no esquema efectivo antes de afirmar exposição ou revogação efectiva. Não há evidência de exploração ou teste de produção nesta documentação.

## 4. Arquitectura-alvo e limites

Usar vínculo escola-utilizador activo como escopo canónico, com catálogo versionado de capacidades por produto e presets de perfil geridos pela plataforma. Modelar capacidades por recurso e operação (por exemplo, provas.rever, provas.aprovar, matriculas.criar, pagamentos.validar, acessos.gerir). Nomes ilustrativos; inventariar contratos antes de fixar identificadores. Evoluir para atribuições de perfis por escola com unicidade, integridade referencial e auditoria. Avaliar reutilização do esquema actual antes de criar tabelas. Não depender de dados editáveis pelo utilizador, cargo, UI, localStorage ou JWT antigo para autorizar. Evitar duas fontes concorrentes de verdade.

Permitir composição somente dentro de um catálogo e limites de delegação: quem concede não pode conceder capacidades que não tem direito de delegar; administração da plataforma nunca delegável pela escola. Proteger o último administrador legítimo, operações concorrentes e atribuições entre escolas. Autorização negativa por defeito para perfis/capacidades desconhecidos. Guardar actor, escola, alvo, alteração, motivo e data; não registar PII desnecessária. Revogação efectiva mesmo com JWT emitido antes da alteração; validar Storage, Realtime, RPC e caches. Não considerar sidebar uma fronteira de segurança.

Performance: consultas de vínculo e capacidades indexadas, resolução por pedido e sem N+1 no dashboard; medir p95 e planos de execução de RLS antes/depois. Caches apenas com invalidação/versionamento e sem prolongar autorização revogada. Evitar subscrições Realtime adicionais só para desenhar menu.

## 5. Plano incremental (PRs independentes)

| Frente | Prioridade | Entrega / saída |
|---|---|---|
| F1 CRM/onboarding (#548) | P0 | Recolha de cargos e intenção de acesso; sem migração ou RBAC novo; CI/visual aprovados antes do merge |
| F2 Fundação de autorização | P0 | Inventário de guards/API/RPC/RLS/Storage/Realtime; harmonizar diretor e heranças; presets/capacidades e atribuição transaccional; compatibilidade legada |
| F3 Gestão pedagógica e consulta institucional | P0 | Perfil académico sem mutações financeiras; leitura institucional sem mutações e com limites de dados/exportação; reaproveitar portais |
| F4 Secretaria granular | P0 | Distinguir chefia/auxiliar; permitir delegação controlada; proteger notas, transferências, documentos e pagamentos segundo responsabilidade |
| F5 Pessoal/RH | P1 | Gestão docente e dados de pessoal restritos; folha salarial/contratos completos fora do MVP |
| F6 UX de gestão de acessos | P1 | Presets, pré-visualização de acesso, sidebar/dashboard por capacidades, estados vazios e auditoria; interface simples, sem texto de compliance |

F2 deve ser coordenada com a frente de hardening de Auth/rotação de senha; não duplicar escritores ou introduzir caminhos alternativos. F3-F6 dependem da fundação. Nenhuma escola recebe novas permissões automaticamente. Não bloquear a activação do Zinga por RH completo; provisionar apenas papéis actualmente suportados e confirmados.

## 6. Critérios de homologação e rollout

- Testes positivos e negativos por perfil e operação, incluindo URL/API directa, chamadas RPC e SQL com utilizador autenticado, Storage/Realtime quando aplicável.
- Dois tenants e utilizadores distintos: tentativa de trocar escola/alvo/identificador, ler dados pessoais de outro tenant, auto-elevar privilégio e delegar fora do limite; tudo negado.
- Revogação com JWT antigo, sessões concorrentes, caches e refresh; alteração de senha obrigatória continua válida. Operações repetidas idempotentes; alterações concorrentes não removem último administrador nem criam estados divergentes.
- Testar fluxos existentes de matrícula, provas, notas, documentos, pagamentos/recibos, bolsas e atribuição docente; não alterar dados académicos/financeiros ou migrações históricas.
- Homologar incrementalmente no PostgreSQL 17 contra esquema efectivo (sem replay histórico como requisito desta frente); validar typecheck, builds e fluxos autenticados em desktop/mobile.
- Rollout por escola e perfil, com equivalência documentada para utilizadores existentes; preservar Curtume. Activar novos presets apenas após testes. Reverter aplicação/flag de activação sem reintroduzir privilégios revogados. Revisar mudanças com responsáveis da escola.

## 7. Decisões em aberto

Quem aprova provas/pautas? Quem autoriza alteração de notas e documentos? Quem gere finanças e quem pode validar/estornar? O assessor precisa de dados individualizados? O RH cobre docentes e demais funcionários? Quem tem autoridade para administrar utilizadores? Confirmar antes de implementar presets definitivos.

Próxima acção: abrir PR de fundação F2 somente após inventário e reconciliação com a auditoria de segurança em curso. Esta documentação não autoriza mudanças em produção.

## 8. Especificação funcional por cargo — reutilizar antes de construir

Esta secção detalha a matriz da secção 2. Os menus abaixo são propostas de apresentação, não permissões já atribuídas. Nenhum cargo institucional fixa automaticamente um perfil. Todos os indicadores devem usar dados reais da escola, ano lectivo/período e filtros autorizados; exemplos numéricos de protótipos nunca viram dados de produção.

| Cargo / ambiente base | Sidebar proposta (apenas capacidades autorizadas) | Dashboard / cards reutilizáveis | Acções e limites |
|---|---|---|---|
| Director Geral — Administração | Dashboard, Relatórios, Académico, Financeiro (consulta), Pessoal (consulta), Calendário, Configurações (se delegado) | Matrículas activas e evolução, receitas/recebimentos, propinas em atraso, aproveitamento, assiduidade, pendências por departamento | Consultar indicadores, comparar períodos, abrir detalhe autorizado; aprovações/gestão institucional apenas se delegadas; sem mutações transaccionais por defeito |
| Assessor do Director Geral — Administração em consulta | Dashboard, Relatórios autorizados, Calendário, Pendências | Mesmos cards executivos, com escopo reduzido e agregação; agenda, pendências e progresso das actividades disponíveis | Acompanhar decisões e relatórios sem editar, aprovar, exportar PII ou aceder a comprovativos, salários, fichas individuais por defeito; acompanhamento formal de decisões é evolução se inexistente |
| Director da Escola — Administração/Operações | Dashboard, Alunos, Turmas & Classes, Professores, Académico, Horários & Calendário, Secretaria, Relatórios, Configurações delegadas | Ocupação, matrículas, distribuição docente, avaliações, frequência, pendências e indicadores financeiros autorizados | Supervisionar operação, autorizar processos delegados, organizar calendário/estrutura; sem acesso financeiro transaccional ou gestão de papéis por inerência ao cargo |
| Subdirector Pedagógico — Operações | Dashboard, Turmas & Classes, Professores, Currículo, Horários & Calendário, Planos de aula, Provas, Avaliações, Notas & Pautas, Frequência, Relatórios académicos | Provas por rever, planos pendentes, turmas sem docente, aulas previstas/realizadas, avaliações próximas, notas em falta, pedidos de reabertura e prontidão de fecho | Rever/solicitar correcção/aprovar provas; acompanhar planos e programa; atribuir docentes, ajustar horários e preparar/autorizar fechos apenas com capacidade explícita; sem pagamentos, cobranças, bolsas, preços ou gestão de utilizadores |
| Chefe da Secretaria Geral — Secretaria | Dashboard, Balcão, Alunos, Admissões, Matrículas & Rematrículas, Transferências, Documentos, Atendimento, Relatórios; Caixa se delegado | Matrículas, fila de atendimento, documentos a emitir, transferências e pendências; resumo de caixa só com capacidade financeira | Supervisionar execução, distribuir trabalho quando suportado, decidir excepções e validar documentos conforme delegação; pagamentos/fecho de caixa não são inerentes ao cargo |
| Auxiliar administrativo — Secretaria | Dashboard, Balcão, Alunos (escopo limitado), Admissões, Matrículas, Documentos e Atendimento; Caixa apenas se autorizado | Tarefas próprias quando disponível, atendimento, matrículas e pedidos pendentes; acções rápidas filtradas | Registar pedidos e dados de alunos, executar matrícula ou serviço autorizado, consultar processo estritamente necessário; não aprovar próprias excepções, editar notas, conceder bolsas, estornar ou gerir acessos por defeito |
| Chefe de RH — Operações/Pessoal | Dashboard, Professores, Pessoal, Carga horária, Horários, Assiduidade; Relatórios de pessoal | Docentes activos, carga contratual/atribuída quando disponível, horários, presença e ocorrências autorizadas | Aproveitar cadastro/carga/horário/ponto docente; evoluir pessoal não docente, férias/licenças e registos de contratos; não confundir cadastro com criação de conta, nem conceder acesso a notas/propinas; processamento salarial fora do MVP |
| Responsável financeiro — Financeiro (confirmar titular) | Dashboard, Recebimentos, Cobranças, Conciliação, Recibos, Fecho, Relatórios, Fiscal/Preços se delegado | Recebido, por receber, comprovativos pendentes, inadimplência, movimentos e fecho | Receber, validar comprovativos, reconciliar, emitir recibo e fechar conforme segregação de funções; estorno, bolsas e preços exigem capacidades específicas; sem alterações académicas |

Os indicadores de despesas, produtividade individual, acompanhamento formal de decisões, assiduidade geral e dados contratuais devem ser inventariados antes de prometer cobertura. Não criar despesas fictícias nem medir produtividade pela contagem de cliques. Caso não exista fonte fiável, omitir o card ou mostrar estado vazio adequado.

### Fluxos de ponta a ponta a preservar

| Fluxo | Actor operacional | Revisão/decisão | Reutilização |
|---|---|---|---|
| Prova | Professor elabora e submete | Subdirector Pedagógico revê, solicita correcções, aprova se autorizado; impressão por responsável delegado | Central de provas, estados, editor, fila de revisão e impressão existentes |
| Plano de aula | Professor prepara/submete | Pedagógico acompanha/revê e devolve quando suportado | Painel de planos e workspace do professor |
| Avaliação e notas | Professor lança para turma/disciplina atribuída | Pedagógico acompanha pendências; reabertura, publicação e fecho só conforme permissão | Grade grid, pedidos de reabertura, cockpit e calendário existentes |
| Atribuição docente e horários | Operador pedagógico autorizado | Director da Escola supervisiona | Formulários de atribuição, carga docente, quadro de horários e regras de integridade actuais |
| Admissão/matrícula/documento | Auxiliar autorizado executa ou prepara | Chefia decide excepções, valida quando exigido | Balcão, dossier, admissões, matrículas, transferências e central documental |
| Propina/serviço | Aluno envia comprovativo; operador financeiro/secretaria autorizado recebe | Validação, emissão, estorno e fecho de acordo com delegação, mantendo histórico | Fila de pagamentos, comprovativos, recibos, caixa e reconciliação existentes |
| Pessoal | RH autorizado actualiza cadastro funcional | Director supervisiona indicadores autorizados | Professores, carga horária, horários e ponto; novas operações só quando não existirem |

Não introduzir aprovação em duplicado em fluxos já homologados. Se não houver estado formal de pedido/revisão, tratar como lacuna de domínio e especificar uma transição transaccional antes da implementação. Não criar acesso de consulta ao portal de professor/aluno por impersonação.

## 9. Inventário de reutilização no código

Inventário estático do snapshot base 302df5153. Caminhos abaixo relativos a apps/web/src. Existência de componente/rota não comprova suporte a todos os perfis nem autorização em produção. Antes de criar nova UI ou endpoint, verificar contratos, props, queries, guards, RPC/RLS e equivalência funcional. Reutilizar a implementação canónica; rotas legadas não são convite a duplicar código.

| Superfície | Base verificada | Adaptação pretendida |
|---|---|---|
| Shell e navegação | components/layout/klasse/{AppShell,Sidebar,Topbar,PortalBottomNav}.tsx; components/layout/shared/{SidebarContainer,SidebarHeader,SidebarNav,SidebarFooter,SidebarContext}.tsx; lib/sidebarNav.ts; lib/navigation.ts | Mesma sidebar e shell. Filtrar grupos/filhos e ações por capacidades; manter escola, rota activa, colapso, responsividade e navegação mobile. Não duplicar sidebar por cargo |
| Dashboard administrativo/executivo | components/layout/escola-admin/{EscolaAdminDashboard,EscolaAdminDashboardContent,EscolaAdminDashboardData,KpiSection,AcademicSection,ChartsSection,OperationalFeedSection,OperationalFocusSection,RadarFinanceiroCard,QuickActionsSection,NoticesSection,EventsSection}.tsx | Composição de secções/cards existentes por capacidade, consulta executiva e assessor com DTOs mínimos; não renderizar nem solicitar dados proibidos |
| Cards e estados transversais | components/dashboard/{KpiCard,KpiCardSkeleton,DashboardHeader,NoticePanel,TaskList}.tsx; components/portal/ui/{PortalStatCard,PortalSurface,PortalSection,PortalEmptyState,PortalLoadingState,PortalStatus,PortalAction,PortalTabs,PortalSheet}.tsx | Preservar hierarquia visual, tokens, loading e estados vazios. Extrair lógica comum apenas quando necessária; não clonar design ou inventar indicadores |
| Operações/pedagógico | components/layout/operacoes/{OperacoesDashboard,OperacoesDashboardData,OperacoesPainelHub,AulasOperacionaisPanel,NotasReaberturaPanel,PlanosAulaReviewPanel}.tsx | Reutilizar painéis pedagógicos e pendências, retirar consultas e acções financeiras para perfil restrito |
| Turmas, currículo, docentes | components/secretaria/{TurmasListClient,TurmaDetailClient,TurmaCurriculoModal,TurmaAtribuirProfessoresModal,AtribuirProfessorForm,ProfessoresListClient}.tsx; components/professores/TeacherWorkloadEditor.tsx | Separar consulta/atribuição/edição de carga/cadastro; usar mecanismos transaccionais já existentes |
| Horários e calendário | components/escola/horarios/{HorariosWorkspace,HorarioEditor,HorarioWizard,SchedulerBoard,SlotsConfig}.tsx; components/professor/ProfessorCalendarWorkspace.tsx | Aproveitar quadro, editor e calendário, com escopo de escola e acções autorizadas; não duplicar fonte de horários |
| Provas e revisão | components/provas/{ProvasWorkspace,ProvasPortalPage,ProvasFilters,ProvaEstadoBadge,ProvasModal,ProvasPrintPanel,ProvasSchedulePanel}.tsx; components/professor/ProfessorExamList.tsx | Mesmos estados, cotação, revisão e impressão; separar elaborar/submeter/rever/aprovar/imprimir; não reescrever editor matemático |
| Notas, pautas, frequência e fecho | components/professor/{GradeEntryGrid,ProfessorGradesWorkspace,ProfessorFrequenciasWorkspace,ProfessorReopeningRequests}.tsx; components/secretaria/{BalcaoPautaGrid,PautaRapidaModal,FaltasJustificacoesQueue}.tsx; app/escola/[id]/(portal)/operacoes/academico/{calendario-avaliacoes,fechamento-academico,fechamento-academico/cockpit,sanidade}/page.tsx | Aproveitar visualização e workflows de revisão; distinguir leitura de notas, lançamento, reabertura, publicação e fecho; não abrir operações históricas automaticamente |
| Secretaria e atendimento | components/secretaria/{KlasseSecretariaUnificada,BalcaoWorkspace,BalcaoAtendimento,BalcaoAcademicOperations,AlunoProfilePanel,AdmissoesInboxClient,AdmissaoWizardClient,MatriculasListClient,RematriculaBalcaoCard,TransferForm}.tsx; components/secretaria/command-center/{CommandCenterShell,CommandCenterStudentDossier,CommandCenterActionBar}.tsx | Mesma experiência de balcão; cards de pendências e ações rápidas condicionados por capacidade; minimizar dados e limitar excepções |
| Documentos | components/secretaria/{SecretariaDocumentosWorkspace,DocumentosEmissaoHub,DocumentosAprovacoesQueue,DocumentosEmitidosList,DocumentosOficiaisBatchClient}.tsx | Reutilizar pedidos/emissão/revisão; manter gates de pagamento, regras de liberação e auditoria; consulta não implica descarregar/emitir |
| Caixa/financeiro | components/secretaria/{ResumoCaixaSecretaria,FechoCaixaCego}.tsx; components/financeiro/{FilaValidacaoPagamentos,ManualProofPreview,ReceivingWorkspaceTabs,RegistoPagamentoModal,ReciboPagamentoCompacto,FechoMovimentacoes,ReverterPagamentoButton}.tsx | Preservar fluxo manual e atomicidade, filtros, comprovativos e histórico; separar visualizar, receber, validar, estornar, fechar |
| RH/pessoal | components/secretaria/ProfessoresListClient.tsx; components/professores/TeacherWorkloadEditor.tsx; components/secretaria/command-center/{FuncionarioContextView,ProfessorContextView}.tsx; app/escola/[id]/(portal)/secretaria/(portal-secretaria)/ponto-professores/page.tsx | Reutilizar ponto e dados docentes autorizados, antes de modelar pessoal não docente e férias; escopo específico para PII de funcionários |

### Regras obrigatórias de UX e composição

- Um shell por ambiente existente, não por título institucional. Presets de capacidades determinam a navegação e a composição do dashboard; nome do cargo é apenas contextual. Reutilizar a mesma rota quando o contrato de autorização é compatível. Adaptar o guard ou extrair uma superfície comum quando necessário, sem liberar o portal administrativo inteiro.
- Uma fonte de definição de navegação (sidebarConfig + composição/filtragem centralizada). Menu pai só aparece com pelo menos um destino autorizado; nenhum link proibido em atalhos, busca global, breadcrumbs, notificações ou links directos. Link activo e escola actual preservados. Mobile usa navegação existente.
- Cards reutilizam a apresentação, mas dados são resolvidos no servidor com escopo mínimo; não buscar payload administrativo completo e esconder visualmente. Listas, contagens, pesquisas, exports, PDFs, downloads e detalhes têm contratos próprios. Consulta agregada não concede consulta nominal.
- Preservar padrão KLASSE: verde #1F6B3B para marca, âmbar #E3B23C para acções, sidebar slate-950, Sora/Geist Mono, rounded-xl, ícones Lucide de 20 px (sidebar) e 16 px (botão). Ícone + texto nas acções desktop. Sem nova paleta, sem criar biblioteca paralela, sem texto de compliance na UI.
- Modal-first para operação desktop/secretaria/admin/financeiro, drawer-first onde já é o padrão mobile/professor/aluno; sem drawers aninhados. Manter acessibilidade, foco, teclado, scroll, loading, error, estados vazios, claro/escuro e zoom.
- Evoluir apenas o que não existe ou não pode ser reutilizado com segurança: perfis/capacidades, composição condicional, DTOs/queries restritos, gestão de pessoal não docente e workflows comprovadamente ausentes. Não duplicar módulos de notas, provas, pagamentos, matrícula, documentos ou horários.

### Aceitação específica de reutilização

1. Cada perfil novo usa shell/sidebar/cards existentes; novo componente deve justificar lacuna de domínio, não diferença de cargo.
2. Comparar screenshots desktop/mobile dos perfis actuais e novos; verificar menus, acções, estados vazios, contrastes, links directos e troca de escola.
3. Nos perfis de consulta e pedagógico, verificar por rede e testes HTTP/SQL que dados financeiros/PII proibidos não chegam ao browser (não apenas invisíveis).
4. Testar reuso de ponta a ponta dos fluxos da secção 8 com utilizadores reais de teste e duas escolas, incluindo tentativa de mutação com perfil de consulta, acesso por URL/API/RPC e revogação.
5. Nenhuma regressão no portal do aluno/professor, pagamentos, provas, Curtume ou onboarding. Medir p95 e chamadas de rede antes/depois, sem N+1 ou novas subscrições desnecessárias.
6. Documentar por componente/rota: reutilizado sem alteração, adaptado, ou novo com justificação; revisão de segurança obrigatória antes de autorizar o rollout.


## 10. Reconciliação auditada — 05/12/2026 (#548 / #550)

Referência verificável: main `902bb5173549eac017eb9cf06cb0a9e2e2f779a8`; #548 `51f6b1d60eea912531501cfab2b90b7f2f0738cd`; #550 `01af83ab34dd4da53db4083a138200e825fcaa73`. Ambas partem de `302df5153a1fb349fbe8e20644b2b21f28475c05`, 2 commits à frente e 9 atrás da main nesta inspecção. [#548](https://github.com/moxi-edtech/moxi-edtech/pull/548), [#550](https://github.com/moxi-edtech/moxi-edtech/pull/550). Este roadmap (#549) é a referência única de decisões de produto e reutilização; a documentação da #550 é o contrato técnico da fundação, não outro roadmap.

| Responsabilidade | Fonte existente / decisão reconciliada |
|---|---|
| Contactos e cargos | `lib/crm/school-contacts.ts` e JSON existente; manter o mesmo schema e os componentes SchoolContactsFields/Card/IntakeReview. Sem tabela ou portal paralelo. `perfil_sugerido` é intenção, não papel nem preset efectivo. |
| Edição de contactos | Reutilizar PATCH `api/super-admin/onboarding/[id]/contacts` (admin CRM, CAS por updated_at, preservação de chaves JSON e no-store). Não criar novo escritor. Distinguir equipa interna CRM (crm_internal_access) de autorização escolar. |
| Identidade e sessão | Reutilizar Auth e contrato de rotação/revogação do hardening; não implementar segunda sessão ou confiar em metadata. |
| Vínculo escolar | `escola_users` por escola/utilizador; candidato #550 é projecção somente leitura. Não duplicar memberships nem criar provisionamento paralelo. |
| Papéis e permissões existentes | `lib/roles.ts`, `lib/permissions.ts`, `lib/portalAccess.ts`, `lib/api/assertEscolaAccessAndPermissions.ts`. Inventariar equivalências por operação e migrar consumidores para uma autoridade efectiva, sem segundo motor permanente, sem união permissiva de grants. |
| Presets e catálogo #550 | Extensão de granularidade e apresentação, não substituição imediata do RBAC. Não mapear cargos livres a grants. Mapear capacidades antigas apenas quando equivalentes ao contrato de domínio; não presumir equivalência de leitura agregada, nominal, exportação ou mutação. |
| Navegação | `sidebarConfig`, Sidebar, PortalBottomNav e AppShell continuam canónicos. `navigation.ts` #550 contém regras e extras candidatos; antes de runtime, consolidar destino/labels/ícones num registry existente, eliminar duplicação de hrefs inclusive filhos, e validar acesso exacto de cada rota. |
| Indicadores | Reutilizar KpiCard e secções do dashboard; catálogo #550 só define apresentação. Reconciliar significado, unidade, período e query de cada métrica com dados existentes. Não criar segunda agregação de receitas, matrículas ou docentes; não enviar payload misto ao browser. |
| Domínios | Reutilizar os workflows da secção 8 e componentes da secção 9. Não criar nova fila de provas, notas, documentos, matrículas, recebimentos, horários ou RH docente. |

### Divergências concretas de autorização (bloqueadoras de activação)

- `roles.ts` aceita diretor; `normalizePapel` converte para admin_escola; lista de portais/defaults não oferece equivalência uniforme. O candidato #550 recusa diretor e não deve alargar o alias automaticamente. Preservar compatibilidade legada até teste de paridade SQL/HTTP.
- `admin_secretaria` herda ADMIN_PERMISSIONS no mapa existente e tem destino default Operações, enquanto a projecção candidata #550 usa Secretaria com indicadores operacionais. É uma diferença deliberadamente conservadora de apresentação, não uma alteração de direitos. Resolver a paridade antes do runtime.
- `assertPortalAccess` usa profiles.role/current_escola_id; `assertEscolaAccessAndPermissions` aceita perfil OU vínculo OU escola_administradores, além de bypass global. Não reutilizar estes caminhos como prova de autorização granular nem juntar permissões do perfil e do vínculo. Migrar guard existente através do hardening, com testes de regressão; preservar caminhos globais legítimos separados.
- `resolveEscolaIdForUser` tem cache de 5 minutos e fallback de profiles/escola_users mesmo após RPC negativa. Não usar como autoridade para novos perfis; distinguir resolução de slug/contexto da autorização viva. Fechar fallback e revogação no hardening, não numa implementação paralela #550.
- #550 repete allowlist de papéis e matriz de capacidades na RPC/contrato TS. Enquanto candidato, exigir teste de paridade exacta papel/portal/capacidades entre SQL e TS; no rollout, uma matriz de autoridade no servidor/DB e parser estrutural defensivo, sem grants calculados por presets. Não transformar o catálogo de UI em autoridade.
- O hardening citado na documentação #550 (c6a686c84) não foi resolvido pelo GitHub nesta revisão (422). O runner exige HARDENING_ROOT. Não afirmar dependências instaladas nem renumerar migrações sem verificar o checkout/ledger efectivo. A main agora contém CRM document review 20280125000100 e message receipts 20280125000200; reconciliar ordem e versões do hardening sem replay histórico.

### Reconciliação com a main actual

#548 toca quatro ficheiros que também mudaram na main desde a base comum: `apps/web/scripts/visual/crm-school-intake.mjs`, `apps/web/src/app/super-admin/onboarding/page.tsx`, `apps/web/src/components/super-admin/CommercialImplementation.tsx`, `apps/web/src/components/super-admin/SchoolIntakeReview.tsx`. Preservar revisão documental, mensagens/lidas, refresh, correcções e estados actuais; reaplicar apenas extensão de contactos. Não substituir ficheiros da main por versões antigas. Validar CAS, privacidade de contactos na ficha CRM, múltiplos directores, contactos legados inválidos (readSchoolContacts actualmente devolve lista vazia quando qualquer entrada falha; não persistir vazio por erro de leitura), e regressões de revisão/mensagens. Ambas PRs alteram portal-visual-fixtures.yml de forma complementar; conservar os filtros e steps das duas sem criar outro workflow. #550 não sobrepõe ficheiros com as alterações da main observadas nesta comparação.

CI observado nos heads antigos: #548 6/6 e #550 10/10 workflows bem-sucedidos; visual sintético e suíte unitária aprovados. Isso não valida a combinação com a main actual, nem a autoridade PG17. Homologação conjunta apenas de produto/UI/contrato de não-concessão; gates independentes para CRM e autorização. Revalidar CI após sincronização de branches em ambiente de integração isolado. Sem aprovação humana de screenshots, sem teste real Auth/RLS/Storage/Realtime e sem execução do runner SQL nesta auditoria.

### Ordem e critérios de saída

1. Actualizar #548 contra main, preservar CRM actual e homologar sem novos acessos.
2. Consolidar hardening já existente, obter SHA acessível e confirmar ledger/definições efectivas, escritores e revogação; não criar outro escritor/guard concorrente.
3. Reconciliar matriz legada com catálogo candidato por operação (incluindo alias/portal), registry de rotas e queries mínimas. Testar paridade SQL/TS e negação por defeito, inclusive sessão antiga e dois tenants.
4. Homologar #550 em isolamento; manter SQL fora do ledger, rotas não aprovadas e AppShell activo inalterado.
5. Somente numa entrega posterior autorizada: migrar consumidores de guards e activar perfis aprovados por escola, sem disfarçar perfis como admin legado.

Decisão desta revisão: documentação e reconciliação de responsabilidades; nenhuma activação, merge, deploy, alteração de dados ou aplicação de migração. Sincronização de branches e reconciliação funcional ainda requerem checkout/testes; não declarar concluídas com base neste documento.


### Evidência complementar — reconciliação funcional isolada (05/12/2026)

O bloqueio de localização do hardening referido acima foi resolvido no Mac: checkout `~/klasse-security-hardening-20261203`, branch `fix/security-auth-privacy-p0`, commit completo `c6a686c8457d96f62d4de746a49688425b0d31d0` (8 commits à frente e 41 atrás de origin/main local no momento da leitura). Não está publicado no GitHub verificado. Já contém `auth/school-user-lifecycle.ts`, `auth/school-user-provisioning.ts`, `authz.ts`, alterações de `resolveEscolaIdForUser.ts`, testes de autorização viva, migrações de limites financeiros, escritor canónico K12 e revogação por sessão. Reutilizar estes contratos e testes; não duplicar o trabalho na #550.

Prova de composição: worktree descartável local `/tmp/klasse-reconcile-548-550.4oUCyJ`, HEAD destacado em main `902bb5173549eac017eb9cf06cb0a9e2e2f779a8`; aplicar diffs funcionais 302df5153..51f6b1d60 e 302df5153..01af83ab3 com git apply --3way --index. Os dois patches aplicaram sem conflitos, 27 ficheiros, 811 inserções/18 remoções; git diff --cached --check aprovado. Ambos os conjuntos de alterações de portal-visual-fixtures.yml preservados. Nenhuma alteração nas branches originais nem no checkout anterior de integração CRM, que já continha alterações staged.

- Node: `node --test --import tsx tests/unit/crm-*.spec.ts tests/unit/institutional-access-foundation.spec.ts`, 65/65 aprovados, zero skips/falhas. Dependências locais partilhadas do checkout moxi-edtech; não equivale a clean install/build/CI remoto.
- PG17: execução do runner existente da #550 contra o checkout real de hardening, em cluster descartável local, terminou com `PASS institutional membership authority: live role, 2 tenants, no self elevation, revocation, password and grants`. Não é prova de Auth/Storage/Realtime hospedado nem instalação contra esquema efectivo.
- Colisão concreta de versão no conjunto local: `20280124000000_security_financial_read_boundaries.sql` (hardening) vs `20280124000000_crm_financial_terms_and_intake_separation.sql` (main). Não alterar a migração CRM existente, não aplicar ambas com a mesma versão e não renumerar histórico. Verificar o ledger efectivo e dependências; somente a migração ainda não aplicada poderá ser renumerada, preservando o SQL e a ordem lógica, com teste incremental próprio.
- A composição local é evidência de compatibilidade de código das duas PRs com a main de referência, não uma branch de release. Não foi feito merge, push de código funcional, deploy, activação ou aplicação em produção. Hardening integral ainda precisa de reconciliação com a main actual, validação incremental do ledger, testes HTTP/serviços e revisão de paridade antes de activar perfis.


### Hardening reconciliado — evidência incremental

Ledger hosted consultado: CRM 20280124000000 instalado; última versão 20280125000200. Candidatos inéditos de segurança foram renumerados para 20280125000300 (financial read boundaries), 20280125000400 (canonical K12 user management), 20280126000000 (live tenant authorization) e 20280127000000 (live session revocation). Nenhuma versão duplicada na árvore; conteúdo SQL preservado. O hardening recuperado foi reaplicado sem conflitos sobre main 902bb5173 e guardado localmente em fix/security-auth-privacy-p0-reconciled, commit 69812c528c12c8a20f43b78cc3770f5dcec1b1b2. Branch original preservada.

Aproveitando contratos existentes, o candidato remove autorização por perfil/tabela legada e cache de authorizeEscolaAction, valida identidade e sessão antes de bypass global e usa vínculo escolar exacto em assertEscolaAccessAndPermissions. Cinco endpoints de gestão de acesso de alunos na Secretaria passam pelo guard da escola efectiva. Testes dirigidos Node 77/77; três contratos PG17 isolados aprovados e runner da autoridade institucional aprovado com numeração nova. #550 runner alinhado em a255ad51a10fda5cec44b0ae9f044859071ece0c. O hardening integral não está pronto para produção: ambiente klasse-homologacao disponível mas sem ledger recente, paridade integral por validar; remaining privileged writers, Auth real, RLS/Storage/Realtime, signed URLs e testes HTTP/concorrrência continuam gates. Sem migração hosted, merge, deploy ou activação; commit funcional ainda local.
