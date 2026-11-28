// Browser events are claims of navigation, never proof of a business mutation.
const PORTALS = ["admin_escola", "secretaria", "financeiro", "professor", "aluno", "super_admin", "outro"] as const;
type Portal = typeof PORTALS[number];
const PAGE_ENTITIES = new Set([
  "page", "home", "dashboard", "perfil", "avisos", "horario", "academico", "financeiro_portal", "identidade_digital",
  "documentos", "documentos_oficiais", "alunos_list", "turmas_list", "turma_detail", "classes_list", "classe_detail",
  "alertas", "admissoes_inbox", "admissao_wizard", "relatorios", "exportacoes", "professores_list", "fluxo_academico",
  "reclassificacao_finalistas", "virada_ano_wizard", "operacoes_academicas", "pendencias_pos_virada", "ocupacao",
  "turmas_ocupacao", "financeiro_precos", "relatorios_detalhados", "billing_settings", "escola_monitor", "escola_edit",
  "escola_create", "escolas_list", "usuarios_list", "usuario_create", "billing_list", "health_dashboard",
  "centros_formacao_list", "centros_formacao_create", "plans_commercial_settings", "partner_commissions_cockpit",
  "diagnostics", "formacao_subscriptions_cockpit", "student_reclassification",
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isAuditSchoolId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

export type ClientAudit = { portal: Portal; action: "PAGE_VIEW" | "CLIENT_REPORTED_PASSWORD_CHANGE"; entity: string; escolaId: string | null };
export function parseClientAudit(value: unknown): ClientAudit | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const portal = PORTALS.find(p => p === row.portal);
  if (!portal || (row.escolaId != null && !isAuditSchoolId(row.escolaId))) return null;
  if (row.acao === "SENHA_ALTERADA" && portal === "outro" && row.entity === "usuario" && row.escolaId == null)
    return { portal, action: "CLIENT_REPORTED_PASSWORD_CHANGE", entity: "usuario", escolaId: null };
  if (row.acao !== "PAGE_VIEW" || portal === "outro" || typeof row.entity !== "string" || !row.entity) return null;
  return { portal, action: "PAGE_VIEW", entity: PAGE_ENTITIES.has(row.entity) ? row.entity : "page", escolaId: isAuditSchoolId(row.escolaId) ? row.escolaId.toLowerCase() : null };
}
const SCHOOL_PORTAL_ROLES: Record<string, readonly string[]> = {
  admin_escola: ["admin", "admin_escola", "staff_admin", "diretor", "admin_financeiro", "admin_secretario", "admin_secretaria"],
  secretaria: ["secretaria", "admin", "admin_escola", "staff_admin", "diretor", "secretaria_financeiro", "admin_secretaria", "admin_secretario"],
  financeiro: ["financeiro", "admin_financeiro", "secretaria_financeiro", "admin", "admin_escola", "staff_admin"],
  professor: ["professor"],
  aluno: ["aluno", "encarregado"],
};
export function membershipAllowsPortal(portal: Portal, role: unknown): boolean {
  return typeof role === "string" && (SCHOOL_PORTAL_ROLES[portal]?.includes(role) ?? false);
}
