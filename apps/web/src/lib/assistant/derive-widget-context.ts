import type { AiWidgetContext } from "./screen-context";

/**
 * Deriva o contexto que o widget de IA recebe a partir do pathname.
 *
 * Estava dentro de um `useMemo` no AppShell e por isso não tinha teste nenhum,
 * apesar de decidir o contexto de TODAS as páginas. Extraído para aqui para
 * poder ser exercido diretamente — ver tests/unit/assistant-widget-context.spec.ts.
 *
 * A ordem das regras é significativa: a primeira que casa vence, e as regras são
 * prefixos cada vez mais largos. `/configuracoes/estrutura` tem de vir primeiro
 * porque tanto `/admin/configuracoes/estrutura` como
 * `/operacoes/configuracoes/estrutura` casariam nos ramos `/admin` e `/operacoes`
 * mais abaixo.
 */
export function deriveWidgetContext(pathname: string): AiWidgetContext {
  // A Oferta Formativa vive fisicamente em admin/ e é re-exportada em operacoes/.
  // Sem esta regra caía em `dashboard` — o assistente pensava estar no dashboard
  // enquanto o utilizador olhava para os cursos e níveis de ensino.
  if (pathname.includes("/configuracoes/estrutura")) {
    return { module: "academico", page: "estrutura", entityType: "none" };
  }

  if (pathname.includes("/admin/comunicacao/whatsapp")) {
    return { module: "whatsapp", page: "central_whatsapp", entityType: "none" };
  }
  if (pathname.includes("/admin/avisos") || pathname.includes("/comunicacao")) {
    return { module: "comunicacao", page: "comunicados", entityType: "notice" };
  }
  if (pathname.includes("/financeiro")) {
    return {
      module: "financeiro",
      page: pathname.includes("/radar") ? "radar" : "financeiro",
      entityType: pathname.includes("/radar") ? "invoice" : "none",
    };
  }
  if (pathname.includes("/secretaria")) {
    return {
      module: "secretaria",
      page: pathname.includes("/alunos") ? "alunos" : "secretaria",
      entityType: pathname.includes("/alunos") ? "student" : "none",
    };
  }
  // O Balcão pertence funcionalmente à Secretaria, mesmo sob /operacoes.
  // Não inferir um aluno individual apenas a partir da rota.
  if (pathname.includes("/operacoes/alunos") || pathname.includes("/operacoes/matriculas")) {
    return { module: "secretaria", page: pathname.includes("/operacoes/alunos") ? "alunos" : "matriculas", entityType: "none" };
  }
  if (pathname.includes("/operacoes/balcao")) {
    return { module: "secretaria", page: "balcao", entityType: "none" };
  }
  if (pathname.includes("/operacoes")) {
    return { module: "operacoes", page: "operacoes", entityType: "none" };
  }
  if (pathname.includes("/admin/ai")) {
    return { module: "classe_ai", page: "actions" };
  }
  if (pathname.includes("/admin")) {
    return { module: "dashboard", page: "admin" };
  }
  return { module: "dashboard" };
}

/**
 * Superfícies onde a assistência operacional ambiente pode aparecer.
 *
 * Isto é distribuição de apresentação, nunca autorização: quem decide se o
 * actor pode ver/resolver pendências é o servidor (setup/state, fence
 * PAPEL_GROUP_ESCOLA_ADMIN_SETUP). Professor e aluno não estão nessa fence,
 * por isso os portais /professor e /aluno nunca derivam contexto.
 *
 * Regras conservadoras, por segmentos exactos e âncoras de fim de rota:
 * - só rotas que existem no repo (sidebarNav.ts + árvore (portal)/);
 * - sub-rotas só quando enumeradas (ex.: configuracoes/avaliacao); páginas de
 *   detalhe/edição (turmas/123/editar, professores/123) ficam de fora;
 * - configuracoes (raiz) e configuracoes/sistema ficam de fora de propósito:
 *   já são a superfície de pendências (SistemaStatusContent com host/fila),
 *   um toast ambiente duplicaria a lista que está no ecrã. As sub-páginas de
 *   configuração com domínio próprio (avaliacao, calendario, turmas,
 *   estrutura, financeiro, mensalidades, identidade) têm contexto próprio;
 * - vistas de impressão nunca recebem assistência ambiente.
 */
export type OperationalAssistContext =
  | "teachers"
  | "classes"
  | "academic"
  | "finance"
  | "secretaria"
  | "timetables"
  | "evaluation"
  | "direccao"
  | "dashboard";

const ESCOLA = String.raw`^/escola/[^/]+`;
// Configurações com domínio próprio, partilhadas por admin/ e operacoes/.
const CONFIG = String.raw`(?:admin|operacoes)/configuracoes`;

const OPERATIONAL_ASSIST_ROUTES: ReadonlyArray<readonly [RegExp, OperationalAssistContext]> = [
  // Professores (gestão docente; nunca o portal /professor).
  [new RegExp(String.raw`${ESCOLA}/(?:operacoes/professores|admin/professores|secretaria/professores|professores)/?$`), "teachers"],
  // Turmas e classes.
  [new RegExp(String.raw`${ESCOLA}/(?:operacoes/turmas|operacoes/classes|admin/turmas|secretaria/turmas|secretaria/classes|turmas|${CONFIG}/turmas|${CONFIG}/estrutura)/?$`), "classes"],
  // Horários.
  [new RegExp(String.raw`${ESCOLA}/(?:operacoes/horarios(?:/(?:quadro|slots))?|horarios(?:/(?:quadro|slots))?)/?$`), "timetables"],
  // Avaliação e realização de avaliações.
  [new RegExp(String.raw`${ESCOLA}/(?:avaliacoes|operacoes/notas|admin/notas|operacoes/provas|admin/provas|secretaria/provas|operacoes/academico/calendario-avaliacoes|admin/operacoes-academicas/calendario-avaliacoes|secretaria/operacoes-academicas/calendario-avaliacoes|${CONFIG}/avaliacao|admin/configuracoes/avaliacao-frequencia)/?$`), "evaluation"],
  // Financeiro: preços, início financeiro e dados bancários (IBAN vive em
  // configuracoes/identidade — ver FINANCE_IBAN_MISSING em setupStateClient).
  [new RegExp(String.raw`${ESCOLA}/(?:operacoes/financeiro(?:/(?:tabelas-mensalidade|cobrancas|recebimentos))?|operacoes/radar|operacoes/fecho-diario|financeiro(?:/(?:dashboard|tabelas-mensalidade|cobrancas|recebimentos|configuracoes/precos))?|${CONFIG}/(?:financeiro|mensalidades|identidade))/?$`), "finance"],
  // Académico e calendário escolar.
  [new RegExp(String.raw`${ESCOLA}/(?:operacoes/academico|operacoes/operacoes-academicas|admin/operacoes-academicas|secretaria/operacoes-academicas|operacoes/calendario|admin/calendario|secretaria/calendario|${CONFIG}/calendario)/?$`), "academic"],
  // Secretaria e balcão de matrículas (funcionalmente secretaria, mesmo sob
  // /operacoes). Recebimentos da secretaria ficam aqui: sem kinds financeiros.
  [new RegExp(String.raw`${ESCOLA}/(?:secretaria(?:/(?:dashboard|alunos|admissoes|matriculas|rematricula|balcao|acesso|acesso-alunos|recebimentos|fecho-diario|documentos|documentos-oficiais))?|operacoes/(?:alunos|admissoes|matriculas|rematricula))/?$`), "secretaria"],
  // Direcção (DG/DP): só kinds académicos; o servidor filtra a projecção.
  [new RegExp(String.raw`${ESCOLA}/direccao/?$`), "direccao"],
  // Dashboards dos portais autorizados (operacoes/admin) e dashboard partilhado.
  [new RegExp(String.raw`${ESCOLA}/(?:operacoes/dashboard|admin/dashboard|admin|operacoes|dashboard)/?$`), "dashboard"],
];

export function deriveOperationalAssistContext(pathname: string): OperationalAssistContext | null {
  if (!pathname) return null;
  // Portais sem fence de setup e vistas de impressão: nunca distribuir.
  if (/^\/escola\/[^/]+\/(?:aluno|professor)(?:\/|$)/.test(pathname)) return null;
  if (/(?:^|\/)print(?:\/|$)/.test(pathname)) return null;
  for (const [route, context] of OPERATIONAL_ASSIST_ROUTES) {
    if (route.test(pathname)) return context;
  }
  return null;
}
