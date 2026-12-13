# Director Pedagógico — backlog pós-produção (2026-12-13)

Branch: fix/pedagogical-dashboard-backlog (a partir de main).
Referência: PR #667. Não alterar produção a partir desta auditoria.

## P0 — composição canónica, não cópia visual
- A Direcção actual usa EscolaAdminDashboardContent em mode=operacoes; o Director Pedagógico usa DirectorAcademicDashboard -> PedagogicalDashboardPresentation.
- Ambos reutilizam EstadoVitalBanner e OperacoesPainelHub, mas o hub altera títulos, grid, skeleton e cartão conforme a presença de afterCounters. O Pedagógico recebe academicOnly sem afterCounters.
- Extrair a composição de apresentação da Direcção em secções partilhadas e ordenadas, separando a variante visual do conteúdo financeiro. Preservar os componentes, modais, rótulos, breakpoints e espaçamentos pedagógicos exactos da Direcção.
- Unificar indicadores académicos, acompanhamento diário, atalhos, pendências, navegação e demais superfícies pedagógicas. Não enviar dados financeiros ou administrativos ao cliente pedagógico nem apenas ocultá-los. Usar autoridade institucional verificada e leitores canónicos com escola/polo/ano.
- Inventariar todos os botões/modais/links da Direcção: pedagógico autorizado, restrito ao Director-Geral, ou misto (projectar apenas dados/acções pedagógicas). Não duplicar writers ou regras de negócio.

## P0 — autorização e observabilidade
Logs de produção, janelas UTC 12/12 03:00–13/12 03:00 e 13/12 03:00–17:17 (13/12):
- get_teacher_compliance_status: 19 + 2 HTTP 403; 19 + 2 ACADEMIC_FORBIDDEN no PostgreSQL (possível correspondência, não somar). A função instalada verifica período, tenant, staff e cada teacher ID. O helper internal.klasse_grade_staff já inclui diretor_pedagogico: não adicionar o cargo cegamente. API secretaria/professores combina IDs de teachers e professores legados; conferir domínio dos IDs, escola do período, membership e polo. A API ignora o erro RPC e devolve OK por omissão (falso positivo). Distinguir indisponível de OK e reconciliar consumidor com leitor seguro.
- get_users_by_role: 24 permission denied hoje. Consumidores: dispatchAdminNotificacao, dispatchFinanceiroNotificacao, dispatchProfessorNotificacao, dispatchSecretariaNotificacao, trigger de eventos. Catálogo actual: EXECUTE authenticated e service_role, anon sem EXECUTE; SECURITY DEFINER owner postgres com BYPASSRLS, corpo filtra p_escola_id/p_roles sem validar actor/tenant. Risco de leitura transversal: fechar via contrato canónico e autorização explícita ou executor interno restrito após mapear os consumidores. Não conceder permissões genéricas para resolver os erros.
- idempotency_keys: 2 permission denied ontem (DELETE scope professor_notas); investigar separadamente, sem abrir escrita directa.
- current_tenant_escola_id: 1 permission denied ontem; grant actual authenticated=true, service_role=true. Investigar contexto do executor.
- Logs agregados não atribuem os eventos ao utilizador pedagógico. Correlacionar com request IDs, logs Cloudflare e sessão JWT real; distinguir recusas esperadas de regressões.

## P1 — backlog funcional
Auditar estado efectivo de reconciliação histórica, finalistas, declarações, pendências pós-virada, documentos oficiais e fechos. Reutilizar arquivo académico e escritores aprovados. Sem replay histórico; preservar resultados encerrados e isolamento de dados.

## Gate
- Comparação desktop/mobile da Direcção e Pedagógico (mesmos componentes, ordem e variantes para domínios autorizados).
- Percorrer todos os cartões, modais e deep links com JWT real do Director Pedagógico; testar permissões de leitura/escrita, escola/polo/ano, sessão revogada e acessos negativos a finanças, dados pessoais restritos e outros tenants.
- Verificar que não há chamadas financeiras do Pedagógico, que erros não viram zeros/OK, e que os outros perfis não sofrem regressões.
- CI integral e homologação antes de autorizar merge/deploy. Nenhum SQL aplicado ou código funcional alterado nesta auditoria.

## Incremento 2 — implementação na branch
- QuickActionsSection é o host dos dois portais. No Director Pedagógico ficam os dois atalhos pedagógicos da Direcção: Quadro de Horários e Central de provas. As restantes funções autorizadas mantêm a navegação lateral. O modal de horários partilha shell, listagem HorariosWorkspace e SchedulerBoard; o adaptador DP mantém DirectorTimetableEditor e CAS, porque HorarioEditor legado usa leitores/escritores não homologados para DP.
- Foco da operação partilha o modal e FocusMetricCard. As pendências são projectadas por capacidade: turmas, horários, documentos, fechos, provas, planos e reaberturas. A consulta de horários só ocorre ao abrir o foco. Não transmitir OperationalSnapshot ao DP.
- Compliance: a RPC instalada exige IDs de public.professores, mas a API enviava a união de IDs de teachers e professores. Corrigido o domínio de identidade e estado de falha (null/Indisponível em vez de OK).
- Notificações: quatro dispatchers recorriam ao cliente anónimo quando não recebiam um cliente explícito. Substituído pelo cliente de sessão do servidor, com autenticação verificada; manter clientes explícitos dos executores legítimos. Não conceder EXECUTE a anon.
- P0 SQL ainda aberto: get_users_by_role continua SECURITY DEFINER com acesso directo a authenticated e corpo sem tenant guard. Separar destinatários internos dos leitores públicos com escopos verificados; homologar notificações e triggers antes de instalação. Não resolver com service_role genérico.
- P0 notas: catálogo de produção confirma ausência de política DELETE e SELECT/UPDATE por tenant em idempotency_keys. A limpeza da rota professor/notas não pode ser resolvida concedendo DELETE. Reconciliar a idempotência actor-bound com o writer CAS transaccional, incluindo erros de rede e retry após commit; não apagar locks antigos sem prova.
- current_tenant_escola_id: sem correlação de actor/executor do evento isolado; grants actuais não justificam ampliação.
- Não foram efectuadas alterações SQL nem deploy. A validação final exige JWT real, comparação desktop/mobile, CI e reconsulta de logs após promoção.

## Incremento 3 — editor atómico e candidatos de autorização
- A Direcção e o Pedagógico utilizam a mesma listagem, modal e editor CAS manual nos atalhos de Operações; o DG conserva ligação para ferramentas avançadas no workspace existente. O guard HTTP exige identidade institucional actual e as mesmas roles/capacidades exactas do contrato SQL instalado. O caminho legado de primeira publicação continua limitado à capacidade específica.
- Catálogos de homologação e produção: hashes idênticos de get_users_by_role (11b022cfee6fd176628e00827eee204a), lancar_notas_batch 8 argumentos (86e5a85534eab4f854f9181efe1ef84d), current_tenant_escola_id (40665cdf393711476bd8d8f58da930f9). O editor SQL CAS de homologação já contempla a Direcção, sem novo escritor.
- Candidato notification_recipient_scope.sql: mantém assinatura e a via service_role já existente; exige sessão/vínculo/tenant/rotação activos, restringe cargos destinatários, bloqueia finanças ao DP e limita professores ao polo/turma. Ainda exige validação dos triggers, todos os dispatchers e actores legados no catálogo alojado.
- Candidato professor_grade_atomic_idempotency.sql: overload transaccional que chama o escritor existente; reserva os escopos antigo e novo, chave derivada de actor e payload, lock transaccional e resposta persistida com a nota. Nenhum DELETE concedido. Requer instalação coordenada com a API nova, sem replay nem limpeza automática de locks históricos.
- PostgreSQL 17 descartável: testes de ACL, rejeição entre escolas/polos/cargos, sessão revogada simulada, rollback e repetição do pedido aprovados. O fixture usa doubles explícitos de auth e do escritor de notas, NÃO constitui JWT ou teste do escritor real. Suite web dirigida 90/90.
- Homologação alojada: Alfa e Beta são sintéticas e não têm turmas nem utilizadores DP. Tentativa de provisionar conta de teste bloqueada pela integração; nenhuma sessão real do DP obtida. Não afirmar homologação integral dos cartões/modais. Erro isolado current_tenant_escola_id nos logs não inclui actor/executor; não alargar EXECUTE.
- NO_GO: não instalar candidatos em produção, nem merge/deploy. Falta prova concorrente com writer real, sessões reais e regressões de notificações/horários, homologação visual autenticada e CI integral.

## Incremento 4 — Balcão académico individual
- BalcaoWorkspace reutiliza CommandCenterShell, CommandCenterStudentDossier e DossierTabs nos dois contextos. O caminho académico não monta o hook de perfil operacional, picker legado, action registry, painéis retidos, QuickDocHub, matrícula, edição cadastral ou financeiro.
- Topbar e lista académica abrem a mesma superfície; fechar a consulta conserva a lista/filtros. Deep links usam o mesmo workspace em variante de página; ano seleccionado integra o escopo da chave e do pedido. O leitor confirma a matrícula contextual exacta devolvida pela RPC em vez de promover uma matrícula antiga a actual.
- O endpoint existente de dossier aceita context=academic exclusivamente com autoridade institucional actual de DP + students.read, contrato privado activo, escola exacta, e projection loader existente. Sem serviço privilegiado, sem chamadas financeiras ou ciclo de vida administrativo. A resposta normalizada mantém campos financeiros vazios apenas por compatibilidade de tipos, sem factos financeiros.
- Frequência: reutiliza GET de matrícula, página até 50 registos. Para DP valida a matrícula pela projecção privada do aluno e ano da escola, e não pela leitura directa de matriculas, bloqueada pela política restritiva. Só monta a aba se attendance.read. Os resumos e evidências permanecem sujeitos às políticas restritivas instaladas; não há nova escrita.
- 95/95 testes dirigidos (fixtures de HTTP e renderização, não JWT real); mantêm as regressões operacionais. Sem SQL novo, sem alterações a dados, permissões ou deploy.
- P0 remanescente: resultados oficiais individuais/notas detalhadas e documentos académicos não integrados no novo Balcão. O guard instalado internal.klasse_history_read admite DP via classe grade_staff por tenant, sem recorte explícito de polo; não ampliar consumidores desse leitor até reconciliar a fronteira. Necessária evidência JWT real de frequência, resultados, isolamento e revogação. Typecheck integral e CI ainda não comprovados.

## Incremento 5 — notas e resultados no Balcão
- Aba "Notas e resultados" no mesmo dossier académico, habilitada por grades.read e carregada sob demanda. Seleção por matrícula/ano e filtro trimestral das avaliações; páginas de 50. Preserva notas zero, isenções, escalas e estados pendentes.
- Candidato forward-only pedagogical_student_results_read.sql: extensão do leitor existente com modo student e matrícula exacta; valida turma, escola, aluno, ano e capacidade students.read + grades.read. Hash da base igual em produção/homologação; resposta legada preservada. Duas políticas restritivas para históricos/exames, usando o guard instalado específico de notas e validação explícita da sessão lectiva. Nenhum grant novo.
- Classificações trimestrais/aproveitamento: vw_boletim_por_matricula + normalizeClassificacoesRows, sem fórmula paralela. MV pode estar desactualizada; a interface distingue a projecção das notas lançadas e do resultado final encerrado. Histórico anual/disciplinas: apenas snapshot fechado e matrícula exacta, não recalcula. Exames regulares: estados submetido/validado, sem contornar fronteiras documentais existentes de PAP/dependências externas.
- 97/97 testes dirigidos e teste PostgreSQL 17 descartável aprovados. O fixture simula autoridade e predicados de escopo; não equivale a sessão JWT alojada nem prova do plano de execução em produção.
- Candidato ainda não instalado; API falha fechada se o modo student estiver indisponível. Falta homologar com sessões reais e dados de exame/fecho, confirmar typecheck/CI, e validar fontes específicas PAP/dependências e resultados qualitativos quando aplicáveis. Sem produção, replay histórico, ou nova tabela.

## Incremento 6 — consulta académica transversal
- Director-Geral, Secretaria e ficha completa do aluno reutilizam DossierAcademicResults/DossierTabs; o acesso é anunciado pelo servidor com autoridade institucional actual, não pelo portal indicado pelo cliente.
- Leitor staff conserva as roles exactas já autorizadas pelo guard de notas instalado (exclui financeiro isolado, professor, aluno); matrícula, turma e sessão lectiva verificadas na RLS do actor. Sem ampliar RPC privilegiada de DP, sem carregamento de dossier financeiro no pedido section=grades. DP mantém a projecção privada e candidato SQL do incremento 5.
- PostgREST: relações explícitas de disciplina via curso_matriz_disciplina_id_fkey; ano lectivo validado separadamente porque não existe FK de matriculas para anos_letivos no catálogo consultado.
- Portal do Aluno reutiliza AcademicAssessmentRows/AcademicGradeValue (variante mobile), exclusivamente com dados já publicados/autorizados pelos leitores do próprio portal. Preserva pagamento, PDF, ocultação de notas, reapreciação, melhoria e estado histórico. Não consome o endpoint staff nem recebe exames/fechos internos inéditos.
- 123/123 testes dirigidos aprovados. JWT alojado, validação visual e CI integral ainda pendentes; sem mudanças de SQL, permissões, dados ou produção neste incremento.

## Autonomia docente e publicação de horários — 13/12
- Reconciliado com main ce9eddf603ce0b07ad3a55de1e4181159eaaea96, preservando recuperação, CAS, actor/escola e autosave de rascunhos.
- Selecção manual: candidato forward-only teacher_assignment_autonomy.sql remove filtros obrigatórios de competência/turno e limite de três; mantém recomendação, vínculo institucional, suspensão, escopo de turma, regime de docência e conflitos reais. Permite atribuição em rascunho da primeira publicação; mantém protecção de rascunho concorrente quando já existe versão oficial. Editor reassocia docentes confirmados sem mudar tempos/salas. Não instalado.
- Modal de horário recebe permissões verificadas pelo backend e abre editor directamente. Publicação continua explícita e protegida por CAS. Gerador respeita professor confirmado mesmo com preferência de turno diferente. Atribuição manual em massa não filtra competências.
- Produção: Curtume, Escola KLASSE e Zinga têm gestão de turmas, atribuições, horários/edição/sincronização, leitura de notas e reabertura activadas; students, attendance, academic_close e academic_documents continuam desactivados. Não alterar gates sem homologação com JWT real. Gestão completa de notas, pauta oficial, frequência e paridade dos restantes modais continuam por validar.
- Evidência: 158/158 testes dirigidos; cinco hashes da base do candidato iguais em produção e homologação. Sem aplicação SQL, typecheck integral, CI ou JWT real confirmados neste incremento. NO-GO produção; validar atribuição e publicação de professor sem competência registada, concorrência e isolamento, preservar rascunho e versão oficial, antes de instalar.
