import "server-only";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { HTTP_404_ACTIONS, isCorrelationId, isHttp404Route } from "@/lib/professor/http-404-contract";

// The caller MUST requireSuperAdminRoute before using this service-role reader.
export async function readProfessor404Events() {
  const admin = createServiceRoleClient();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const result = await admin.from("audit_logs")
    .select("id,escola_id,created_at,action,entity,details")
    .eq("command_center_source", "server_operation").eq("portal", "professor")
    .in("action", [...HTTP_404_ACTIONS]).gte("created_at", since)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(51);
  if (result.error || !result.data) throw new Error("PROFESSOR_HTTP_404_UNAVAILABLE");
  const rows = result.data.slice(0, 50).flatMap(row => {
    if (!isHttp404Route(row.action, row.entity)) return [];
    const details = row.details;
    const requestId = details && typeof details === "object" && !Array.isArray(details) && "request_id" in details
      ? details.request_id : null;
    if (!isCorrelationId(requestId)) return [];
    return [{ id: row.id, schoolId: row.escola_id, createdAt: row.created_at, action: row.action, route: row.entity, requestId }];
  });
  const ids = [...new Set(rows.flatMap(r => r.schoolId ? [r.schoolId] : []))];
  const schools = ids.length ? await admin.from("escolas").select("id,nome").in("id", ids) : { data: [], error: null };
  if (schools.error) throw new Error("PROFESSOR_HTTP_404_SCHOOLS_UNAVAILABLE");
  const names = new Map<string, string>((schools.data ?? []).map((s): [string, string] => [s.id, s.nome]));
  return { items: rows.map(r => ({ ...r, school: r.schoolId ? names.get(r.schoolId) ?? r.schoolId : "Não identificada" })), truncated: result.data.length > 50 };
}
