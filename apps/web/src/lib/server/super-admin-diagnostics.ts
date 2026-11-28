import "server-only";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { summarizeOutboxError } from "./outbox-error";

type SummaryRow = { status: string; total: number | string; oldest: string | null };
/** Call only after verified active global profile authorization. Existing RPC is the SSOT. */
export async function readOutboxSummary() {
  const admin = createServiceRoleClient();
  const result = await (admin as any).rpc("get_outbox_status_summary");
  if (result.error || !Array.isArray(result.data)) throw new Error("OUTBOX_SUMMARY_UNAVAILABLE");
  return (result.data as SummaryRow[]).reduce((acc, row) => {
    const total = Number(row.total);
    if (!Number.isSafeInteger(total) || total < 0) throw new Error("INVALID_OUTBOX_COUNT");
    const oldest = row.oldest ? Date.parse(row.oldest) : NaN;
    acc[row.status] = { total, oldest_age_minutes: Number.isFinite(oldest) ? Math.max(0, Math.floor((Date.now() - oldest) / 60000)) : null };
    return acc;
  }, {} as Record<string, { total: number; oldest_age_minutes: number | null }>);
}
export async function readOutboxFailures(offset: number, schoolId: string | null) {
  const admin = createServiceRoleClient();
  const pageSize = 25;
  let query = admin.from("outbox_events").select("id,escola_id,event_type,status,attempts,max_attempts,created_at,next_attempt_at,last_error", { count: "exact" }).in("status", ["failed", "dead"]).order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + pageSize - 1);
  if (schoolId) query = query.eq("escola_id", schoolId);
  const result = await query;
  if (result.error || result.count == null) throw new Error("OUTBOX_FAILURES_UNAVAILABLE");
  const rows = result.data ?? [];
  const ids = [...new Set(rows.flatMap(row => row.escola_id ? [row.escola_id] : []))];
  const schools = ids.length ? await admin.from("escolas").select("id,nome").in("id", ids) : { data: [], error: null };
  if (schools.error) throw new Error("SCHOOLS_UNAVAILABLE");
  const names = new Map<string, string>((schools.data ?? []).map((row): [string, string] => [row.id, row.nome]));
  return { total: result.count, pageSize, items: rows.map(row => ({
    id: row.id, escolaId: row.escola_id, escola: row.escola_id ? names.get(row.escola_id) ?? "Escola não identificada" : "Sistema central",
    event: row.event_type === "financeiro_recibo_pagamento" ? "Emissão automática de recibo" : "Evento de processamento",
    status: row.status, attempts: row.attempts, maxAttempts: row.max_attempts, createdAt: row.created_at,
    nextAttemptAt: row.status === "failed" ? row.next_attempt_at : null, diagnostic: summarizeOutboxError(row.last_error),
  })) };
}
