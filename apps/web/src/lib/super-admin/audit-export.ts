import { parseClientAudit } from "@/lib/audit/client-event";
export const AUDIT_EXPORT_PAGE_SIZE = 500;
export const AUDIT_PORTALS = ["admin_escola","secretaria","financeiro","professor","aluno","super_admin","outro"] as const;
const billingActions = ["BILLING_INSTRUCTIONS_RESENT","BILLING_SUBSCRIPTION_UPDATED","BILLING_SUBSCRIPTION_SUSPENDED","BILLING_SUBSCRIPTION_REACTIVATED","BILLING_RECEIPT_CONFIRMED","BILLING_RECEIPT_REJECTED"];
export type AuditExportRow = { id: number; created_at: string | null; escola_id: string | null; portal: string | null; action: string | null; entity: string | null; command_center_source: string | null };
export function safeAuditExport(row: AuditExportRow) {
  const portal = AUDIT_PORTALS.find(p => p === row.portal) ?? "por_classificar";
  const source = row.command_center_source === "portal_report" ? "portal_report"
    : row.command_center_source === "server_operation" ? "server_operation" : "legacy_unverified";
  const page = source === "portal_report" && row.action === "PAGE_VIEW"
    ? parseClientAudit({ portal, acao: "PAGE_VIEW", entity: row.entity, escolaId: row.escola_id }) : null;
  const billing = source === "server_operation" && row.entity === "assinaturas" && row.action !== null && billingActions.includes(row.action);
  return {
    id: row.id, created_at: row.created_at, escola_id: row.escola_id, portal, source,
    action: page ? "PAGE_VIEW" : billing ? row.action : source === "legacy_unverified" ? "LEGACY_UNVERIFIED" : "OPERATION_UNCLASSIFIED",
    entity: page?.entity ?? (billing ? "assinaturas" : null),
  };
}
export function csvAuditCell(value: unknown): string {
  const raw = value == null ? "" : String(value);
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replace(/"/g, '""') + '"';
}
export function parseAuditExportFilters(params: URLSearchParams) {
  for (const name of ["format","days","portal","offset"]) if (params.getAll(name).length > 1) return null;
  const format = params.get("format") ?? "csv";
  const days = params.get("days") ?? "90";
  const offset = params.get("offset") ?? "0";
  const portal = params.get("portal");
  if ((format !== "csv" && format !== "json") || !/^\d{1,2}$/.test(days) || Number(days) < 1 || Number(days) > 90 ||
    !/^\d{1,6}$/.test(offset) || Number(offset) > 100000 || Number(offset) % AUDIT_EXPORT_PAGE_SIZE !== 0 ||
    (portal !== null && !AUDIT_PORTALS.some(p => p === portal))) return null;
  return { format, days: Number(days), offset: Number(offset), portal };
}
