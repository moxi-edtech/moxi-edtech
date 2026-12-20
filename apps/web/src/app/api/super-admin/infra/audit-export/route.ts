import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { AUDIT_EXPORT_PAGE_SIZE, csvAuditCell, parseAuditExportFilters, safeAuditExport, type AuditExportRow } from "@/lib/super-admin/audit-export";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const noStore = { "Cache-Control": "private, no-store" };
export async function GET(req: Request) {
  try {
    const auth = await requireSuperAdminRoute();
    if (!auth.ok) return auth.response;
    const filters = parseAuditExportFilters(new URL(req.url).searchParams);
    if (!filters) return NextResponse.json({ ok: false, error: "Filtro inválido." }, { status: 400, headers: noStore });
    const since = new Date(Date.now() - filters.days * 86400000).toISOString();
    // Global export is metadata only. Never transfer raw details or identity fields.
    let query = createServiceRoleClient().from("audit_logs")
      .select("id,created_at,escola_id,portal,action,entity,command_center_source", { count: "exact" })
      .gte("created_at", since).order("created_at", { ascending: false }).order("id", { ascending: false })
      .range(filters.offset, filters.offset + AUDIT_EXPORT_PAGE_SIZE - 1);
    if (filters.portal) query = query.eq("portal", filters.portal);
    const result = await query.returns<AuditExportRow[]>();
    if (result.error || !Array.isArray(result.data) || result.count == null || !Number.isSafeInteger(result.count) || result.count < 0)
      return NextResponse.json({ ok: false, error: "Exportação indisponível." }, { status: 503, headers: noStore });
    const items = result.data.map(safeAuditExport);
    const remaining = result.count > filters.offset + items.length;
    const headers = { ...noStore, "X-Total-Count": String(result.count), "X-Export-Offset": String(filters.offset), "X-Export-Truncated": String(remaining),
      "Content-Disposition": 'attachment; filename="super_admin_audit_metadata_' + (filters.offset + 1) + '_' + (filters.offset + items.length) + '_de_' + result.count + '.' + filters.format + '"' };
    if (filters.format === "json") return NextResponse.json({ items, total: result.count, offset: filters.offset, hasMore: remaining }, { headers });
    const columns = ["id","created_at","escola_id","portal","source","action","entity"] as const;
    const csv = [columns.map(csvAuditCell).join(","), ...items.map(row => columns.map(key => csvAuditCell(row[key])).join(","))].join("\n");
    return new NextResponse(csv, { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível concluir a operação." }, { status: 500, headers: noStore });
  }
}
