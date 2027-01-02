import type { NavItem, SidebarRole } from "../sidebarNav";

export const FISCAL_SCHOOL_ROLES = ["financeiro", "admin_financeiro", "diretor"] as const;
export type FiscalSchoolRole = typeof FISCAL_SCHOOL_ROLES[number];
export type FiscalSchoolNavigation = { schoolId: string; schoolSlug: string | null; userId: string; role: FiscalSchoolRole };
export type FiscalSchoolDocument = { id: string; number: string; type: "FT" | "FR" | "RC" | "NC" | "ND"; date: string; total: string };
export type FiscalSchoolProjection = { active: true; role: FiscalSchoolRole; documents: FiscalSchoolDocument[]; hasMore: boolean };

export function parseFiscalSchoolProjection(value: unknown): FiscalSchoolProjection | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.active !== true || !(FISCAL_SCHOOL_ROLES as readonly unknown[]).includes(v.role) ||
      !Array.isArray(v.documents) || v.documents.length > 50 || typeof v.has_more !== "boolean") return null;
  const documents: FiscalSchoolDocument[] = [];
  for (const doc of v.documents) {
    if (!doc || typeof doc !== "object" || typeof doc.id !== "string" ||
        typeof doc.number !== "string" || !["FT", "FR", "RC", "NC", "ND"].includes(doc.type) ||
        typeof doc.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(doc.date) ||
        typeof doc.total !== "string" || !/^\d+\.\d{2}$/.test(doc.total)) return null;
    documents.push({ id: doc.id, number: doc.number, type: doc.type, date: doc.date, total: doc.total });
  }
  return { active: true, role: v.role as FiscalSchoolRole, documents, hasMore: v.has_more };
}

// Presentation only. The same authenticated database gate is re-read when the workspace opens.
export function withFiscalSchoolNavigation(items: NavItem[], portal: SidebarRole | null,
  schoolParam: string | null | undefined, actor: string | null, grant: FiscalSchoolNavigation | null): NavItem[] {
  if (!grant || !actor || !schoolParam || actor !== grant.userId ||
      (schoolParam !== grant.schoolId && schoolParam !== grant.schoolSlug)) return items;
  const root = "/escola/" + encodeURIComponent(schoolParam);
  if (portal === "operacoes" && grant.role === "admin_financeiro") {
    return items.map(item => item.href === root + "/operacoes/financeiro"
      ? { ...item, children: [...(item.children ?? []), { href: root + "/operacoes/financeiro/documentos-fiscais", label: "Fiscal" }] }
      : item);
  }
  if (portal === "financeiro" && grant.role === "financeiro") {
    const at = items.findIndex(item => item.section === "Gestão escolar");
    const fiscal: NavItem = { href: root + "/financeiro/documentos-fiscais", label: "Fiscal", icon: "FileText", section: "Gestão financeira" };
    return at < 0 ? [...items, fiscal] : [...items.slice(0, at), fiscal, ...items.slice(at)];
  }
  return items;
}

export function fiscalDirectorHref(schoolId: string) {
  return "/escola/" + encodeURIComponent(schoolId) + "/direccao?area=fiscal";
}
