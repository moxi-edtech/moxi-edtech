# Paridade do Director Pedagógico — matriz

Decisão do David (2026-12-17): acesso completo a todo o domínio pedagógico/académico da própria escola, nas mesmas telas do Director Geral, nunca tela mínima paralela. Registo executável em `apps/web/src/lib/institutional-access/pedagogical-parity.ts`, guarda em `apps/web/tests/unit/pedagogical-parity-matrix.spec.ts`. Estado real de hoje: **P** paridade · **L** leitura/parcial · **S** sem acesso. Gap: (a) menu/rota/UI · (b) API/capability · (c) SQL/activação/homologação · (d) decisão de produto.

| Superfície | Menu | Rota DG | Área | Escrita | Estado | Gap | Nota |
|---|---|---|---|---|---|---|---|
| Dashboard direcção | sim | `/operacoes/dashboard` | dashboard | não | P | — | DirectorAcademicDashboard partilhado pelos dois directores. |
| Visão académica / Operações Académicas | sim | `/operacoes/academico` | visao-academica | não | P | — | Mesma página operacoes/academico. |
| Alunos lista e ficha académica | sim | `/operacoes/alunos` | alunos | parcial | L | d | Mesma lista/ficha; sem criar aluno, credenciais nem financeiro — fronteira por decidir. |
| Matrículas/admissões e nova matrícula | não | `/operacoes/admissoes` | — | não | S | d | Sem alias; fronteira com a secretaria por decidir. |
| Rematrículas, janelas e reconciliação | não | `/operacoes/rematricula` | — | não | S | d | Sem alias; fronteira por decidir. |
| Turmas lista/criar/editar | sim | `/operacoes/turmas` | turmas | sim | P | — | Mesmos cartões e formulário, variante académica, escrita canónica. |
| Preparar turmas (próximo ano) | sim | `/operacoes/turmas/preparar` | preparar-turmas | sim | P | — | NextYearClassPlan partilhado. |
| Ocupação | sim | `/operacoes/turmas/ocupacao` | ocupacao | não | P | — |  |
| Classes lista e detalhe | sim | `/operacoes/classes` | classes | parcial | P | — | Detalhe monta o mesmo ClasseDetailClient do Director Geral, com ou sem currículo publicado; edição estrutural vive no currículo. |
| Professores grelha e detalhe | sim | `/operacoes/professores` | professores | parcial | P | d | Mesmo workspace e dados reais (#732/#733); sem BI, contactos nem contrato — dados sensíveis por decidir. |
| Cadastro docente, acesso, reenvio e senha | sim | `/operacoes/professores` | professores | parcial | L | c | Código da #729 merged; gate SQL por activar. |
| Atribuições, substituição, remoção, regime e carga | sim | `/operacoes/turmas` | docencia | sim | P | c | Mesmo modal, capabilities separadas por acção. Primeira atribuição e troca com rascunho+publicado dependem do candidato SQL pedagogical_first_assignment_timetable_sync_v1 (#752+#751), ainda não aplicado. |
| Funcionários não docentes | não | `/operacoes/funcionarios` | — | não | S | d | Administrativo; fronteira por decidir. |
| Acessos ao portal (alunos) | não | `/operacoes/acesso-alunos` | — | não | S | d | Sem alias; fronteira por decidir. |
| Currículo, classes, cursos, disciplinas e publicar | sim | `/operacoes/configuracoes/turmas` | curriculo | parcial | P | b | Mesmo workspace; sem excluir classes persistidas nem commit global. |
| Oferta formativa / instalar cursos | sim | `/operacoes/configuracoes/estrutura` | oferta | sim | P | c | Condicionado a sonda de backend por escola. |
| Horários montar, editar e publicar | sim | `/operacoes/horarios/quadro` | horarios | parcial | P | b | Mesmo editor; sem configuração estrutural do montador. |
| Calendário escolar e configuração | sim | `/operacoes/calendario` | calendario | parcial | P | c | Escrita com capability e sonda de backend. |
| Calendário de avaliações | sim | `/operacoes/academico/calendario-avaliacoes` | calendario-avaliacoes | parcial | L | c | Escrita só com calendar.manage concedida. |
| Sistema de avaliação (modelos e regras) | sim | `/operacoes/configuracoes/avaliacao` | avaliacao | sim | P | c | Publicar/reaplicar modelo indisponível para todos (Academic Core), não é gap do papel. |
| Notas: gestão e pautas (leitura) | sim | `/operacoes/notas` | notas | não | P | — | GradeOverview partilhado. |
| Lançamento de notas | sim | `/operacoes/notas/lancamento` | lancamento-notas | não | L | b | Área existe e exige grades.write; o bundle completo nem o inclui. |
| Reaberturas, excepções e aprovações | sim | `/operacoes/academico` | reaberturas | sim | P | — | Central de Aprovações partilhada. |
| Provas: revisão e aprovação | sim | `/operacoes/provas` | provas | sim | P | — |  |
| Provas: autoria, distribuição e impressão | não | `/operacoes/provas` | provas | não | L | b | Capabilities existem no contrato; guard de backend devolve author/distribute false. |
| Planos de aula (revisão) | sim | `/operacoes/academico/planos-aula` | planos | sim | P | — |  |
| Frequência/assiduidade e fecho de período | sim | `/operacoes/academico/frequencia` | frequencia | sim | P | — | Fecho de período partilhado. |
| Fechamento trimestral, cockpit e sanidade | sim | `/operacoes/academico/fechamento-academico` | fechos | sim | P | c | Workspaces partilhados; homologação dos ciclos pendente. |
| Virada do ano / fecho anual | sim | `/admin/operacoes-academicas/wizard` | virada | sim | P | — | Condicionado a ano expirado. |
| Históricos, reconciliação, pós-virada e finalistas | sim | `/operacoes/academico/reconciliacao-historica` | historicos | parcial | P | c | Finalistas atrás de flag de ambiente por homologar. |
| Documentos oficiais, declarações e exportações | sim | `/operacoes/documentos-oficiais` | documentos | parcial | L | d | Tipos académicos; sem certificados — fronteira por decidir. |
| Relatórios académicos (mapa de aproveitamento) | sim | `/operacoes/relatorios/mapa-aproveitamento` | relatorios | não | P | d | Auditoria e mensal escolar sem acesso; mensal mistura financeiro. |
| Arquivo académico | sim | `/operacoes/academico/arquivo` | arquivo | não | P | c | Condicionado a sonda de backend. |
| Configurações académicas (hub) | sim | `/operacoes/configuracoes` | configuracoes | parcial | L | d | Estrutura, calendário, avaliação, currículo e fluxos; excepções noutras operações. |
| Fluxos académicos (regras e ligações) | sim | `/operacoes/configuracoes/fluxos` | fluxos | sim | P | c | Escritor homologado em homologação com sessões DG/DP (Fatia C #743, 26 PASS); paridade só com candidato aplicado e gate ligado por escola. Pedidos e janelas continuam nas áreas próprias. |
| Comunicação, avisos, alertas e WhatsApp | não | `/operacoes/comunicacao` | — | não | S | d | Comunicado académico vs geral por decidir. |
| Assist académico (resolução no lugar) | não | `/direccao` | — | não | S | b | Host canónico excluído da apresentação pedagógica: diagnóstico transversal inclui financeiro; exige diagnóstico filtrado por capability. |

Gestão de acessos: `/admin/gestao-acessos` para o Pedagógico só entra via RPC `klasse_identity_admin_portals` com flag de homologação e o candidato restringe-o a relações académicas em leitura — sem excesso inequívoco a corrigir nesta fatia.
Assist académico: bloqueado por contrato — o host canónico está excluído da apresentação pedagógica porque o diagnóstico transversal inclui financeiro; montar exige diagnóstico filtrado por capability no servidor, sem segundo diagnóstico nem novo escritor. Dono: backend/Core com David.
