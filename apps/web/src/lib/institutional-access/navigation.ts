import { sidebarConfig, type NavItem } from "../sidebarNav";
import { type Capability, type InstitutionalPortal, recognizedCapabilities } from "./catalog";

// Exact templates, no wildcard inheritance. An unmapped destination is excluded.
// Route approval is independent of capability selection: both are required.
const root = "/escola/[escolaId]";
const rules: Readonly<Record<string, Capability>> = {
  "/admin/dashboard":"dashboard.read", "/operacoes/dashboard":"dashboard.read",
  "/secretaria":"dashboard.read", "/financeiro":"dashboard.read",
  "/admin/alunos":"students.read", "/operacoes/alunos":"students.read", "/secretaria/alunos":"students.read",
  "/admin/professores":"teachers.read", "/operacoes/professores":"teachers.read",
  "/admin/turmas":"classes.read", "/admin/turmas?status=pendente":"classes.read",
  "/operacoes/turmas":"classes.read", "/operacoes/turmas?status=pendente":"classes.read",
  "/operacoes/turmas/ocupacao":"classes.read", "/operacoes/classes":"classes.read",
  "/secretaria/turmas":"classes.read", "/secretaria/classes":"classes.read",
  "/operacoes/configuracoes/estrutura":"curriculum.read",
  "/horarios/quadro":"schedules.read", "/operacoes/horarios/quadro":"schedules.read",
  "/operacoes/calendario":"calendar.read", "/secretaria/calendario":"calendar.read",
  "/operacoes/academico/calendario-avaliacoes":"calendar.read", "/admin/operacoes-academicas/calendario-avaliacoes":"calendar.read",
  "/operacoes/academico":"academic.summary", "/admin/operacoes-academicas":"academic.summary",
  "/operacoes/provas":"exams.read", "/operacoes/academico/fechamento-academico":"academic.close",
  "/operacoes/academico/fechamento-academico/cockpit":"academic.close",
  "/operacoes/relatorios/mapa-aproveitamento":"reports.academic", "/secretaria/relatorios/mapa-aproveitamento":"reports.academic",
  "/admin/relatorios":"reports.operations", "/secretaria/relatorios":"reports.operations",
  "/secretaria/admissoes":"admissions.read", "/secretaria/admissoes/nova":"admissions.create",
  "/secretaria/matriculas":"enrollments.read", "/secretaria/rematricula":"enrollments.create",
  "/secretaria/rematricula/janelas":"enrollments.exceptions",
  "/secretaria/rematricula/reconciliacao":"enrollments.exceptions",
  "/secretaria/balcao":"desk.use", "/secretaria/documentos":"documents.read",
  "/secretaria/documentos-oficiais":"documents.issue", "/admin/documentos-oficiais":"documents.issue",
  "/secretaria/ponto-professores":"staff.attendance",
  "/financeiro/pagamentos":"finance.read", "/financeiro/recebimentos":"payments.validate",
  "/financeiro/cobrancas":"finance.read", "/financeiro/conciliacao":"finance.reconcile",
  "/financeiro/fecho-diario":"finance.close", "/financeiro/configuracoes/precos":"finance.pricing",
  "/financeiro/tabelas-mensalidade":"finance.pricing", "/financeiro/fiscal":"finance.fiscal",
  "/financeiro/relatorios":"reports.finance", "/financeiro/relatorios/mensal-escolar":"reports.finance",
  "/financeiro/relatorios/propinas":"reports.finance", "/financeiro/relatorios/fluxo-caixa":"reports.finance",
  "/financeiro/relatorios/pagamentos-status":"reports.finance", "/financeiro/relatorios/detalhados":"reports.finance",
  "/admin/configuracoes":"school.settings",
};
const extras: Record<InstitutionalPortal, NavItem[]> = {
  admin: [{href:root+"/operacoes/calendario",label:"Calendário",icon:"CalendarDays"}],
  operacoes: [{href:root+"/secretaria/ponto-professores",label:"Assiduidade docente",icon:"CalendarDays"}],
  secretaria: [{href:root+"/secretaria/balcao",label:"Balcão",icon:"ClipboardList"},{href:root+"/secretaria/documentos",label:"Documentos",icon:"FileText"}],
  financeiro: [{href:root+"/financeiro/recebimentos",label:"Recebimentos",icon:"Wallet"}],
};
function rule(href: string): Capability | undefined {
  if (!href.startsWith(root+"/") || !Object.prototype.hasOwnProperty.call(rules, href.slice(root.length))) return;
  return rules[href.slice(root.length)];
}
/** Synthetic planning only. Never pass these as approvals in a live portal. */
export function candidateRouteTemplates(requested: readonly unknown[]): string[] {
  const granted = recognizedCapabilities(requested);
  return Object.entries(rules).filter(([, cap]) => granted.has(cap)).map(([path]) => root+path);
}
/** Presentation only. Caller must supply server-authorized, tenant-scoped capabilities AND exact route approvals.
 * Missing/unknown destinations fail closed. Existing navigation is not modified. */
export function composeInstitutionalNavigation(portal: InstitutionalPortal, granted: readonly unknown[], approvedRoutes: readonly string[]): NavItem[] {
  const caps = recognizedCapabilities(granted);
  const approved = new Set(approvedRoutes);
  const allowed = (href: string) => {
    const cap = rule(href);
    return cap !== undefined && caps.has(cap) && approved.has(href);
  };
  const source = [...(sidebarConfig[portal] ?? []), ...(extras[portal] ?? [])];
  const result: NavItem[] = [];
  const seen = new Set<string>();
  for (const item of source) {
    const children = (item.children ?? []).filter(child => allowed(child.href)).map(({href,label})=>({href,label}));
    if (!allowed(item.href) && children.length === 0) continue;
    // A parent can be present as a group, never linking to a denied route.
    const href = allowed(item.href) ? item.href : children[0].href;
    if (seen.has(href)) continue;
    seen.add(href);
    result.push({href,label:item.label,icon:item.icon,...(children.length ? {children} : {})});
  }
  return result;
}
