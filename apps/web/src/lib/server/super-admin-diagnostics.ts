import "server-only";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { summarizeOutboxError } from "./outbox-error";
import { describeOperation, describeFailure, OUTBOX_OPERATIONS, type FailureFilters } from "@/lib/super-admin/outbox-diagnostics";

import { parseOutboxSummary } from "@/lib/super-admin/global-metrics";
/** Call only after verified active global profile authorization. Existing RPC is the SSOT. */
export async function readOutboxSummary() {
  const admin = createServiceRoleClient();
  const result = await admin.rpc("get_outbox_status_summary");
  if (result.error || !Array.isArray(result.data)) throw new Error("OUTBOX_SUMMARY_UNAVAILABLE");
  const summary = parseOutboxSummary(result.data, Date.now());
  if (!summary) throw new Error("INVALID_OUTBOX_SUMMARY");
  return summary;
}
export async function readOutboxFailures(filters: FailureFilters) {
  const { offset, schoolId, status, operation, since } = filters;
  const admin = createServiceRoleClient();
  const pageSize = 25;
  let query = admin.from("outbox_events").select("id,escola_id,event_type,status,attempts,max_attempts,created_at,next_attempt_at,last_error", { count: "exact" }).in("status", ["failed", "dead"]).order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + pageSize - 1);
  if (schoolId) query = query.eq("escola_id", schoolId);
  if (status) query = query.eq("status", status);
  if (operation === "other") query = query.not("event_type", "in", "(" + OUTBOX_OPERATIONS.map(x => x.value).join(",") + ")");
  else if (operation) query = query.eq("event_type", operation);
  if (since) query = query.gte("created_at", since);
  const result = await query;
  if (result.error || result.count == null || !Number.isSafeInteger(result.count) || result.count < 0) throw new Error("OUTBOX_FAILURES_UNAVAILABLE");
  const rows = result.data ?? [];
  const ids = [...new Set(rows.flatMap(row => row.escola_id ? [row.escola_id] : []))];
  const schools = ids.length ? await admin.from("escolas").select("id,nome").in("id", ids) : { data: [], error: null };
  if (schools.error) throw new Error("SCHOOLS_UNAVAILABLE");
  const names = new Map<string, string>((schools.data ?? []).map((row): [string, string] => [row.id, row.nome]));
  return { total: result.count, pageSize, items: rows.map(row => ({
    id: row.id, escolaId: row.escola_id, escola: row.escola_id ? names.get(row.escola_id) ?? "Escola não identificada" : "Sistema central",
    ...describeOperation(row.event_type),
    ...describeFailure(row.event_type, row.status, row.last_error),
    status: row.status, attempts: row.attempts, maxAttempts: row.max_attempts, createdAt: row.created_at,
    nextAttemptAt: row.status === "failed" ? row.next_attempt_at : null, diagnostic: summarizeOutboxError(row.last_error),
  })) };
}
