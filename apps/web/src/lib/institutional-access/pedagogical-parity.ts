import { DIRECTOR_AREA_CAPABILITIES, type DirectorArea } from "./director-routes";

/**
 * Matriz executável de paridade do Director Pedagógico (decisão do David,
 * 2026-12-17): acesso completo a todo o domínio pedagógico/académico da
 * própria escola, nas MESMAS telas do Director Geral, nunca tela mínima
 * paralela.
 *
 * Este registo codifica o estado REAL de hoje — não declara paridade onde
 * há leitura parcial (L) ou ausência (S). Não é autorização, diagnóstico
 * nem escritor: o teste de guarda cruza-o com a sidebar canónica de
 * Operações e com as áreas/capabilities de director-routes. Superfície
 * académica nova sem classificação faz o teste falhar.
 *
 * Estado: P paridade na mesma tela (escrita incluída quando capabilities e
 * gates estão activos) · L só leitura ou escrita parcial · S sem acesso.
 * Classe do gap: a menu/rota/UI · b API/capability · c SQL/activação/
 * homologação · d decisão de produto (fronteira do David).
 */
export type ParityState = "P" | "L" | "S";
export type GapClass = "a" | "b" | "c" | "d";

export type PedagogicalParitySurface = {
  id: string;
  superficie: string;
  /** Aparece no menu projectado do Pedagógico quando autorizado. */
  menu: boolean;
  /** Rota canónica do Director Geral (suffix após /escola/[id]). */
  rota: string;
  /** Área em director-routes; null quando ainda não há alias. */
  area: DirectorArea | null;
  /** Áreas irmãs cobertas pela mesma superfície agrupada. */
  areasExtra?: readonly DirectorArea[];
  escrita: "sim" | "parcial" | "não";
  estado: ParityState;
  gap: GapClass | null;
  nota: string;
};

const s = (
  id: string, superficie: string, menu: boolean, rota: string,
  area: DirectorArea | null, escrita: PedagogicalParitySurface["escrita"],
  estado: ParityState, gap: GapClass | null, nota: string,
  areasExtra?: readonly DirectorArea[],
): PedagogicalParitySurface => ({ id, superficie, menu, rota, area, areasExtra, escrita, estado, gap, nota });

export const PEDAGOGICAL_PARITY: ReadonlyArray<PedagogicalParitySurface> = [
  s("dashboard", "Dashboard direcção", true, "/operacoes/dashboard", "dashboard", "não", "P", null, "DirectorAcademicDashboard partilhado pelos dois directores."),
  s("visao-academica", "Visão académica / Operações Académicas", true, "/operacoes/academico", "visao-academica", "não", "P", null, "Mesma página operacoes/academico."),
  s("alunos", "Alunos lista e ficha académica", true, "/operacoes/alunos", "alunos", "parcial", "L", "d", "Mesma lista/ficha; sem criar aluno, credenciais nem financeiro — fronteira por decidir."),
  s("matriculas", "Matrículas/admissões e nova matrícula", false, "/operacoes/admissoes", null, "não", "S", "d", "Sem alias; fronteira com a secretaria por decidir."),
  s("rematriculas", "Rematrículas, janelas e reconciliação", false, "/operacoes/rematricula", null, "não", "S", "d", "Sem alias; fronteira por decidir."),
  s("turmas", "Turmas lista/criar/editar", true, "/operacoes/turmas", "turmas", "sim", "P", null, "Mesmos cartões e formulário, variante académica, escrita canónica."),
  s("preparar-turmas", "Preparar turmas (próximo ano)", true, "/operacoes/turmas/preparar", "preparar-turmas", "sim", "P", null, "NextYearClassPlan partilhado."),
  s("ocupacao", "Ocupação", true, "/operacoes/turmas/ocupacao", "ocupacao", "não", "P", null, ""),
  s("classes", "Classes lista e detalhe", true, "/operacoes/classes", "classes", "parcial", "P", null, "Detalhe monta o mesmo ClasseDetailClient do Director Geral, com ou sem currículo publicado; edição estrutural vive no currículo."),
  s("professores", "Professores grelha e detalhe", true, "/operacoes/professores", "professores", "parcial", "P", "d", "Mesmo workspace e dados reais (#732/#733); sem BI, contactos nem contrato — dados sensíveis por decidir."),
  s("cadastro-docente", "Cadastro docente, acesso, reenvio e senha", true, "/operacoes/professores", "professores", "parcial", "L", "c", "Código da #729 merged; gate SQL por activar."),
  s("atribuicoes", "Atribuições, substituição, remoção, regime e carga", true, "/operacoes/turmas", "docencia", "sim", "P", "c", "Mesmo modal, capabilities separadas por acção. Primeira atribuição e troca com rascunho+publicado dependem do candidato SQL pedagogical_first_assignment_timetable_sync_v1 (#752+#751), ainda não aplicado."),
  s("funcionarios", "Funcionários não docentes", false, "/operacoes/funcionarios", null, "não", "S", "d", "Administrativo; fronteira por decidir."),
  s("acessos-portal", "Acessos ao portal (alunos)", false, "/operacoes/acesso-alunos", null, "não", "S", "d", "Sem alias; fronteira por decidir."),
  s("curriculo", "Currículo, classes, cursos, disciplinas e publicar", true, "/operacoes/configuracoes/turmas", "curriculo", "parcial", "P", "b", "Mesmo workspace; sem excluir classes persistidas nem commit global."),
  s("oferta", "Oferta formativa / instalar cursos", true, "/operacoes/configuracoes/estrutura", "oferta", "sim", "P", "c", "Condicionado a sonda de backend por escola."),
  s("horarios", "Horários montar, editar e publicar", true, "/operacoes/horarios/quadro", "horarios", "parcial", "P", "b", "Mesmo editor; sem configuração estrutural do montador."),
  s("calendario", "Calendário escolar e configuração", true, "/operacoes/calendario", "calendario", "parcial", "P", "c", "Escrita com capability e sonda de backend.", ["configuracao-calendario"]),
  s("calendario-avaliacoes", "Calendário de avaliações", true, "/operacoes/academico/calendario-avaliacoes", "calendario-avaliacoes", "parcial", "L", "c", "Escrita só com calendar.manage concedida."),
  s("avaliacao", "Sistema de avaliação (modelos e regras)", true, "/operacoes/configuracoes/avaliacao", "avaliacao", "sim", "P", "c", "Publicar/reaplicar modelo indisponível para todos (Academic Core), não é gap do papel."),
  s("notas", "Notas: gestão e pautas (leitura)", true, "/operacoes/notas", "notas", "não", "P", null, "GradeOverview partilhado."),
  s("lancamento-notas", "Lançamento de notas", true, "/operacoes/notas/lancamento", "lancamento-notas", "não", "L", "b", "Área existe e exige grades.write; o bundle completo nem o inclui."),
  s("reaberturas", "Reaberturas, excepções e aprovações", true, "/operacoes/academico", "reaberturas", "sim", "P", null, "Central de Aprovações partilhada."),
  s("provas-revisao", "Provas: revisão e aprovação", true, "/operacoes/provas", "provas", "sim", "P", null, ""),
  s("provas-autoria", "Provas: autoria, distribuição e impressão", false, "/operacoes/provas", "provas", "não", "L", "b", "Capabilities existem no contrato; guard de backend devolve author/distribute false."),
  s("planos", "Planos de aula (revisão)", true, "/operacoes/academico/planos-aula", "planos", "sim", "P", null, ""),
  s("frequencia", "Frequência/assiduidade e fecho de período", true, "/operacoes/academico/frequencia", "frequencia", "sim", "P", null, "Fecho de período partilhado."),
  s("fechos", "Fechamento trimestral, cockpit e sanidade", true, "/operacoes/academico/fechamento-academico", "fechos", "sim", "P", "c", "Workspaces partilhados; homologação dos ciclos pendente.", ["fechos-cockpit", "fechos-sanidade"]),
  s("virada", "Virada do ano / fecho anual", true, "/admin/operacoes-academicas/wizard", "virada", "sim", "P", null, "Condicionado a ano expirado."),
  s("historicos", "Históricos, reconciliação, pós-virada e finalistas", true, "/operacoes/academico/reconciliacao-historica", "historicos", "parcial", "P", "c", "Finalistas atrás de flag de ambiente por homologar.", ["finalistas", "pos-virada"]),
  s("documentos", "Documentos oficiais, declarações e exportações", true, "/operacoes/documentos-oficiais", "documentos", "parcial", "L", "d", "Tipos académicos; sem certificados — fronteira por decidir.", ["declaracoes", "exportacoes"]),
  s("relatorios", "Relatórios académicos (mapa de aproveitamento)", true, "/operacoes/relatorios/mapa-aproveitamento", "relatorios", "não", "P", "d", "Auditoria e mensal escolar sem acesso; mensal mistura financeiro."),
  s("arquivo", "Arquivo académico", true, "/operacoes/academico/arquivo", "arquivo", "não", "P", "c", "Condicionado a sonda de backend."),
  s("configuracoes", "Configurações académicas (hub)", true, "/operacoes/configuracoes", "configuracoes", "parcial", "L", "d", "Estrutura, calendário, avaliação, currículo e fluxos; excepções noutras operações."),
  s("fluxos", "Fluxos académicos (regras de matrículas e ligações académicas)", true, "/operacoes/configuracoes/fluxos", "fluxos", "sim", "P", "c", "Workspace comum; escritor homologado em homologação com sessões DG/DP (Fatia C #743, 26 PASS), paridade só em escolas com candidato aplicado e gate ligado; não concede janelas nem pedidos de matrícula."),
  s("comunicacao", "Comunicação, avisos, alertas e WhatsApp", false, "/operacoes/comunicacao", null, "não", "S", "d", "Comunicado académico vs geral por decidir."),
  s("assist", "Assist académico (resolução no lugar)", false, "/direccao", null, "não", "S", "b", "Host canónico excluído da apresentação pedagógica: diagnóstico transversal inclui financeiro; exige diagnóstico filtrado por capability."),
];

/** Capabilities exigidas por superfície, derivadas das áreas canónicas. */
export function parityCapabilities(surface: PedagogicalParitySurface): readonly string[] {
  return surface.area ? DIRECTOR_AREA_CAPABILITIES[surface.area] : [];
}

export function parityCounts() {
  const count = (estado: ParityState) => PEDAGOGICAL_PARITY.filter((x) => x.estado === estado).length;
  return { P: count("P"), L: count("L"), S: count("S"), total: PEDAGOGICAL_PARITY.length };
}

/**
 * Rotas da sidebar de Operações fora do domínio académico, com o motivo.
 * Rota nova na sidebar que não esteja na matriz nem aqui faz o guarda
 * falhar: classificar é obrigatório, silêncio não é classificação.
 */
export const NON_ACADEMIC_SIDEBAR_ROUTES: Readonly<Record<string, string>> = {
  "/operacoes/fecho-diario": "financeiro",
  "/operacoes/financeiro": "financeiro",
  "/operacoes/financeiro/cobrancas": "financeiro",
  "/operacoes/financeiro/conciliacao": "financeiro",
  "/operacoes/financeiro/recebimentos": "financeiro",
  "/operacoes/financeiro/relatorios": "financeiro",
  "/operacoes/financeiro/tabelas-mensalidade": "financeiro",
  "/operacoes/radar": "financeiro (inadimplência)",
  "/operacoes/relatorios/propinas": "financeiro",
  "/operacoes/configuracoes/financeiro": "políticas financeiras",
  "/operacoes/configuracoes/assinatura": "assinatura KLASSE",
  "/operacoes/configuracoes/identidade": "identidade da escola (administrativo)",
  "/operacoes/configuracoes/sistema": "sistema (administrativo)",
  "/operacoes/configuracoes/avancado": "avançado (administrativo)",
  "/operacoes/configuracoes/comunicacao": "canal de comunicação (configuração)",
  "/operacoes/configuracoes/excecoes": "excepções — decisão (d) registada em configuracoes",
  "/operacoes/importacoes": "integração de dados (administrativo)",
  "/operacoes/migracao/alunos": "migração (administrativo)",
  "/operacoes/migracao/historico": "migração (administrativo)",
  "/operacoes/migracao/pautas": "migração (administrativo)",
  "/operacoes/exportacoes": "exportações — superfície documentos",
  "/operacoes/documentos": "declarações — superfície documentos",
  "/operacoes/admissoes/nova": "nova matrícula — superfície matriculas",
  "/operacoes/rematricula/janelas": "janelas — superfície rematriculas",
  "/operacoes/rematricula/reconciliacao": "reconciliação — superfície rematriculas",
  "/operacoes/avisos": "avisos — superfície comunicacao",
  "/operacoes/avisos/novo": "avisos — superfície comunicacao",
  "/operacoes/alertas": "alertas — superfície comunicacao",
  "/operacoes/comunicacao/sms": "comunicação — superfície comunicacao",
  "/operacoes/comunicacao/whatsapp": "comunicação — superfície comunicacao",
  "/operacoes/relatorios": "auditoria — decisão (d) registada em relatorios",
  "/operacoes/relatorios/mensal-escolar": "mensal escolar — decisão (d) registada em relatorios",
  "/operacoes/academico/pendencias-pos-virada": "pós-virada — superfície historicos",
  "/operacoes/academico/reclassificacao-finalistas": "finalistas — superfície historicos",
  "/operacoes/academico/fechamento-academico/cockpit": "cockpit — superfície fechos",
  "/operacoes/academico/sanidade": "sanidade — superfície fechos",
  "/operacoes/configuracoes/calendario": "configuração — superfície calendario",
  "/operacoes/turmas?status=pendente": "pendentes — superfície turmas",
};
