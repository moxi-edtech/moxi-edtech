import type { OutboxMetrics } from "@/app/super-admin/health/types";
import { countValue } from "./global-metrics";
export function parseHealthQueue(value: unknown): OutboxMetrics | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const rows = value as Record<string, unknown>;
  const counts: Record<string, number> = {};
  let oldest: number | null = null;
  for (const [status, raw] of Object.entries(rows)) {
    if (!["pending","processing","failed","dead","sent"].includes(status) || !raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const row = raw as Record<string, unknown>;
    const count = countValue(row.total);
    if (count === undefined || (row.oldest_age_minutes !== null && countValue(row.oldest_age_minutes) === undefined) ||
       (count > 0 && row.oldest_age_minutes === null)) return null;
    counts[status] = count;
    if (status === "pending" && count > 0) oldest = countValue(row.oldest_age_minutes) ?? null;
  }
  return { pending: counts.pending ?? 0, processing: counts.processing ?? 0, failed: counts.failed ?? 0, dead: counts.dead ?? 0, oldest_pending_minutes: oldest };
}
export function queueStatus(metrics: OutboxMetrics | null): "healthy" | "degraded" | "critical" | "unknown" {
  if (!metrics) return "unknown";
  if (metrics.dead > 0 || metrics.failed > 5 || (metrics.oldest_pending_minutes ?? 0) > 60) return "critical";
  return metrics.pending > 20 || metrics.failed > 0 || (metrics.oldest_pending_minutes ?? 0) > 30 ? "degraded" : "healthy";
}
