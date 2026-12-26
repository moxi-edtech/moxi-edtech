import { ACADEMIC_WORKSPACE_ROUTES as academicRoutes } from "../academico/academic-workspace-routes";
import type { InstitutionalAuthority } from "./authority-contract";
import { sidebarConfig, type NavItem } from "../sidebarNav";
import { getDefaultK12PortalPathForRole } from "../permissions";

export function isDirectorRole(role: unknown): role is "diretor" | "diretor_pedagogico" {
  return role === "diretor" || role === "diretor_pedagogico";
}

// Exact aliases point only to an already-authorized academic workspace.
// Neither the route registry nor the requested area grants capabilities.
export const DIRECTOR_LANDING = "/direccao";
export type DirectorArea = "fluxos" | "lancamento-notas" | "configuracoes" | "historicos" | "finalistas" | "pos-virada" | "virada" | "declaracoes" | "exportacoes" | "preparar-turmas" | "visao-academica" | "ocupacao" | "dashboard" | "notas" | "provas" | "docencia" | "turmas" | "classes" | "oferta" | "professores" | "horarios" | "curriculo" | "reaberturas" | "alunos" | "calendario" | "planos" | "frequencia" | "fechos" | "fechos-cockpit" | "fechos-sanidade" | "relatorios" | "documentos" | "avaliacao" | "calendario-avaliacoes" | "configuracao-calendario" | "arquivo";
const pedagogicalAliases: ReadonlyMap<string, DirectorArea> = new Map([
  ["/operacoes/academico/reconciliacao-historica", "historicos"],
  ["/operacoes/academico/reclassificacao-finalistas", "finalistas"],
  ["/operacoes/academico/pendencias-pos-virada", "pos-virada"],
  [academicRoutes.anual, "virada"],
  ["/operacoes/documentos", "declaracoes"],
  ["/operacoes/exportacoes", "exportacoes"],
  ["/admin/dashboard", "dashboard"],
  ["/operacoes/configuracoes", "configuracoes"], ["/admin/configuracoes", "configuracoes"],
  [academicRoutes.fluxos,"fluxos"], ["/admin/configuracoes/fluxos","fluxos"],
  ["/operacoes/configuracoes/estrutura", "oferta"], ["/admin/configuracoes/estrutura", "oferta"],
  ["/operacoes/classes", "classes"],
  ["/admin/alunos", "alunos"], ["/operacoes/alunos", "alunos"],
  ["/admin/notas", "notas"], [academicRoutes.notas, "notas"],
  ["/admin/notas/lancamento","lancamento-notas"], ["/operacoes/notas/lancamento","lancamento-notas"],
  ["/admin/provas", "provas"], ["/operacoes/provas", "provas"],
  ["/admin/turmas", "turmas"], ["/operacoes/turmas", "turmas"],
  ["/secretaria/turmas", "turmas"], ["/turmas", "turmas"],
  ["/operacoes/turmas?status=pendente", "turmas"],
  ["/operacoes/turmas/ocupacao", "ocupacao"],
  ["/operacoes/turmas/preparar", "preparar-turmas"], ["/admin/turmas/preparar", "preparar-turmas"],
  ["/admin/professores", "professores"], ["/operacoes/professores", "professores"], ["/professores", "professores"],
  ["/horarios/quadro", "horarios"], ["/operacoes/horarios/quadro", "horarios"],
  [academicRoutes.agenda, "calendario"],
  [academicRoutes.calendario, "configuracao-calendario"], ["/admin/configuracoes/calendario", "configuracao-calendario"],
  ["/operacoes/academico/arquivo", "arquivo"], ["/admin/operacoes-academicas/arquivo", "arquivo"],
  ["/operacoes/academico", "visao-academica"], ["/admin/operacoes-academicas", "visao-academica"],
  ["/operacoes/academico/planos-aula", "planos"],
  ["/operacoes/academico/frequencia", "frequencia"],
  [academicRoutes.fecho, "fechos"],
  [academicRoutes.prontidao,"fechos-cockpit"],
  [academicRoutes.pendencias,"fechos-sanidade"],
  ["/operacoes/academico/sanidade","fechos-sanidade"],
  ["/admin/operacoes-academicas/fechamento-academico/cockpit","fechos-cockpit"],
  ["/admin/operacoes-academicas/fechamento-academico/sanidade","fechos-sanidade"],
  ["/admin/operacoes-academicas/fechamento-academico", "fechos"],
  ["/operacoes/relatorios/mapa-aproveitamento", "relatorios"],
  ["/operacoes/documentos-oficiais", "documentos"], ["/admin/documentos-oficiais", "documentos"],
  [academicRoutes.avaliacao, "avaliacao"], ["/admin/configuracoes/avaliacao", "avaliacao"],
  ["/operacoes/academico/calendario-avaliacoes", "calendario-avaliacoes"],
  ["/admin/operacoes-academicas/calendario-avaliacoes", "calendario-avaliacoes"],
  ["/admin/configuracoes/turmas", "curriculo"], ["/operacoes/configuracoes/turmas", "curriculo"],
]);
export const DIRECTOR_AREA_CAPABILITIES = {
  configuracoes: ["dashboard.read"],
  fluxos: ["academic.settings.manage"],
  "historicos": ["students.read","grades.read","classes.read"],
  "finalistas": ["students.read","grades.read","classes.read"],
  "pos-virada": ["students.read","grades.read","classes.read"],
  "virada": ["academic.close","grades.read","attendance.read"],
  "declaracoes": ["documents.academic.read"],
  "exportacoes": ["documents.academic.read"],
  "visao-academica": ["academic.summary"],
  "preparar-turmas": ["classes.read","classes.create","classes.edit","curriculum.manage"],
  dashboard: ["dashboard.read"], notas: ["grades.read"], "lancamento-notas":["grades.read","grades.write"],
  oferta: ["classes.read","classes.create","classes.edit","curriculum.read","curriculum.manage"],
  classes: ["classes.read", "curriculum.read"],
  ocupacao:["classes.read"],
  provas: ["exams.review", "exams.approve"],
  docencia: ["classes.read", "teachers.read", "teachers.assign"],
  turmas: ["classes.read"],
  professores: ["classes.read", "teachers.read", "teachers.assign"],
  horarios: ["teachers.assign", "schedules.read"],
  curriculo: ["curriculum.read", "curriculum.manage"],
  reaberturas: ["grades.read", "grades.reopen"], alunos: ["students.read"], calendario: ["calendar.read"],
  planos:["lessons.review"], frequencia:["students.read","attendance.read"],
  "fechos-cockpit":["academic.close","grades.read","attendance.read"],"fechos-sanidade":["academic.close","grades.read","attendance.read"],
  fechos:["grades.read","attendance.read","academic.close"], relatorios:["reports.academic"],
  documentos:["documents.academic.read"], avaliacao:["academic.settings.manage"],
  "calendario-avaliacoes":["calendar.read"],
  "configuracao-calendario":["calendar.read","calendar.manage"],
  arquivo:["classes.read","documents.academic.read","attendance.read","schedules.read","curriculum.read","reports.academic"],
} as const;

// The General Director joins only the explicitly certified class/timetable
// workspace. Other academic domain launches keep their separate gates.
const generalDirectorAreas: ReadonlySet<DirectorArea> = new Set(["dashboard","curriculo","turmas","horarios"]);

export function directorRouteAlias(suffix: string, role: unknown): DirectorArea | null {
  if (!isDirectorRole(role)) return null;
  const normalized = suffix.replace(/\/$/, "");
  if (role === "diretor_pedagogico" && /^\/operacoes\/classes\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(normalized)) return "classes";
  const area = pedagogicalAliases.get(normalized);
  return area && (role === "diretor_pedagogico" || generalDirectorAreas.has(area)) ? area : null;
}

export function isDirectorSchoolPath(suffix: string, role?: unknown): boolean {
  if ((suffix === "/operacoes/gestao-acessos" && role === "diretor") || (suffix === "/admin/gestao-acessos" && role === "diretor_pedagogico")) return true;
  return directorRouteAlias(suffix, role) !== null ||
    suffix === "" || suffix === "/" || suffix === DIRECTOR_LANDING || suffix === DIRECTOR_LANDING + "/";
}

// Dashboard historically accepts ?area for existing bookmarks. All other aliases
// fix the destination area, regardless of the caller's query string.
export function rewriteDirectorQuery(query: URLSearchParams, area: DirectorArea) {
  if (area !== "dashboard") query.set("area", area);
}

export function canAccessDirectorArea(authority: InstitutionalAuthority | null, area: unknown): boolean {
  if (!authority || !isDirectorRole(authority.membershipRole)) return false;
  const selected = area === undefined ? "dashboard" : area;
  if (typeof selected !== "string" || !Object.prototype.hasOwnProperty.call(DIRECTOR_AREA_CAPABILITIES, selected)) return false;
  if (authority.membershipRole === "diretor" && !generalDirectorAreas.has(selected as DirectorArea)) return false;
  if (selected === "configuracoes") return authority.capabilities.includes("dashboard.read") &&
    (["oferta","curriculo","avaliacao","configuracao-calendario","fluxos"] as const).some(area=>canAccessDirectorArea(authority,area));
  return DIRECTOR_AREA_CAPABILITIES[selected as DirectorArea].every(capability => authority.capabilities.includes(capability));
}

export function directorNavigation(authority: InstitutionalAuthority | null, schoolId: string, userId: string): NavItem[] {
  if (!authority || authority.schoolId !== schoolId || authority.userId !== userId ||
      !isDirectorRole(authority.membershipRole) || !authority.capabilities.includes("dashboard.read")) return [];
  const items: NavItem[] = [{href: getDefaultK12PortalPathForRole(authority.membershipRole, schoolId), label: "Dashboard", icon: "LayoutDashboard"}];
  if (authority.membershipRole === "diretor") {
    if (canAccessDirectorArea(authority,"turmas")) items.push({href:pedagogicalActiveHref(schoolId,"turmas"),label:"Turmas",icon:"Users",section:"Académico"});
    if (canAccessDirectorArea(authority,"horarios")) items.push({href:pedagogicalActiveHref(schoolId,"horarios"),label:"Horários",icon:"CalendarDays",section:"Académico"});
  }
  return items;
}

/** The settings hub and sidebar share the exact same authorized destinations.
 * Presentation only: target pages, APIs and RPCs independently recheck authority. */
export function pedagogicalSettingsLinks(authority: InstitutionalAuthority, schoolId: string, userId: string,
  curriculumEnabled: boolean, availableAreas: ReadonlySet<DirectorArea> = new Set()): Record<string,string> {
  if (authority.schoolId!==schoolId || authority.userId!==userId || !canAccessDirectorArea(authority,"configuracoes")) return {};
  const modules = [["estrutura","oferta"],["calendario","configuracao-calendario"],["avaliacao","avaliacao"],["turmas","curriculo"],["fluxos","fluxos"]] as const;
  return Object.fromEntries(modules.filter(([,area])=>canAccessDirectorArea(authority,area) &&
    (area==="curriculo"?curriculumEnabled:area==="oferta"||area==="configuracao-calendario"||area==="fluxos"?availableAreas.has(area):true))
    .map(([id,area])=>[id,pedagogicalActiveHref(schoolId,area)]));
}

/** Project the Director-General navigation onto already-authorized pedagogical
 * workspaces. Keep the canonical labels, sections and icons; never grant routes.
 * Only explicit supported destinations are eligible (no prefix allowlist). */
export function pedagogicalNavigation(
  authority: InstitutionalAuthority,
  schoolId: string,
  userId: string,
  curriculumEnabled: boolean,
  availableAreas: ReadonlySet<DirectorArea> = new Set(),
): NavItem[] {
  const home = directorNavigation(authority, schoolId, userId);
  if (authority.membershipRole !== "diretor_pedagogico" || !home.length) return [];
  const prefix = "/escola/[escolaId]/operacoes";
  const settingsReady=Object.keys(pedagogicalSettingsLinks(authority,schoolId,userId,curriculumEnabled,availableAreas)).length>0;
  const destination = (href: string): string | null => {
    if (!href.startsWith(prefix + "/") && href !== "/escola/[escolaId]/admin/operacoes-academicas/wizard") return null;
    const area = directorRouteAlias(href.slice("/escola/[escolaId]".length), authority.membershipRole);
    if(area==="configuracoes"&&!settingsReady)return null;
    if (area && ["historicos","finalistas","pos-virada","virada","declaracoes","exportacoes"].includes(area) && !availableAreas.has(area)) return null;
    if (!area || !canAccessDirectorArea(authority, area) || (area === "curriculo" && !curriculumEnabled) ||
      ((area === "configuracao-calendario" || area === "arquivo" || area === "oferta" || area === "fluxos") && !availableAreas.has(area))) return null;
    return area === "fluxos" || area === "configuracao-calendario" || area === "fechos" || area === "fechos-cockpit" || area === "fechos-sanidade" ? pedagogicalActiveHref(schoolId, area) : href.replace("[escolaId]", schoolId);
  };
  const result = [...home];
  for (const item of sidebarConfig.operacoes ?? []) {
    if (item.href === prefix + "/dashboard") continue;
    const children = (item.children ?? []).flatMap(child => {
      const href = destination(child.href);
      return href ? [{ href, label: child.href === prefix+"/documentos" ? "Declarações com notas" : child.href.endsWith("/wizard") ? "Fecho anual" : child.label }] : [];
    });
    if(item.href===prefix+"/academico"&&canAccessDirectorArea(authority,"lancamento-notas"))children.push({href:pedagogicalActiveHref(schoolId,"lancamento-notas"),label:"Lançamento de notas"});
    if (item.href === prefix + "/academico" && canAccessDirectorArea(authority, "reaberturas")) {
      children.push({href: home[0].href + "?area=reaberturas", label:"Reaberturas"});
    }
    if(item.href===prefix+"/academico"){
      for(const [area,label] of [["planos","Planos de aula"],["frequencia","Frequência"]] as const){
        if(canAccessDirectorArea(authority,area))children.push({href:pedagogicalActiveHref(schoolId,area),label});
      }
    }
    const href = destination(item.href) ?? children[0]?.href;
    if (!href) continue;
    result.push({href,label:item.label,icon:item.icon,section:item.section,
      ...(children.length ? {children} : {})});
  }
  return result;
}

export function pedagogicalActiveHref(schoolId: string, area: unknown): string {
  const base = "/escola/" + schoolId;
  switch (area) {
    case "fluxos": return base+academicRoutes.fluxos;
    case "configuracoes": return base+"/operacoes/configuracoes";
    case "historicos": return base+"/operacoes/academico/reconciliacao-historica";
    case "finalistas": return base+"/operacoes/academico/reclassificacao-finalistas";
    case "pos-virada": return base+"/operacoes/academico/pendencias-pos-virada";
    case "virada": return base+academicRoutes.anual;
    case "declaracoes": return base+"/operacoes/documentos";
    case "exportacoes": return base+"/operacoes/exportacoes";
    case "arquivo":return base+"/operacoes/academico/arquivo";
    case "configuracao-calendario":return base+academicRoutes.calendario;
    case "preparar-turmas":return base+"/operacoes/turmas/preparar";
    case "visao-academica":return base+"/operacoes/academico";
    case "ocupacao":return base+"/operacoes/turmas/ocupacao";
    case "planos": return base+"/operacoes/academico/planos-aula";
    case "frequencia": return base+"/operacoes/academico/frequencia";
    case "fechos-cockpit":return base+academicRoutes.prontidao;
    case "fechos-sanidade":return base+academicRoutes.pendencias;
    case "fechos": return base+academicRoutes.fecho;
    case "relatorios": return base+"/operacoes/relatorios/mapa-aproveitamento";
    case "documentos": return base+"/operacoes/documentos-oficiais";
    case "avaliacao": return base+academicRoutes.avaliacao;
    case "calendario-avaliacoes": return base+"/operacoes/academico/calendario-avaliacoes";
    case "notas": return base + academicRoutes.notas;
    case "lancamento-notas": return base+"/operacoes/notas/lancamento";
    case "provas": return base + "/operacoes/provas";
    case "turmas": return base + "/operacoes/turmas";
    case "oferta": return base + "/operacoes/configuracoes/estrutura";
    case "classes": return base + "/operacoes/classes";
    case "docencia":
    case "professores": return base + "/operacoes/professores";
    case "calendario": return base + academicRoutes.agenda;
    case "horarios": return base + "/operacoes/horarios/quadro";
    case "curriculo": return base + "/operacoes/configuracoes/turmas";
    case "reaberturas": return base + "/admin/dashboard?area=reaberturas";
    case "alunos": return base + "/operacoes/alunos";
    default: return base + "/admin/dashboard";
  }
}
