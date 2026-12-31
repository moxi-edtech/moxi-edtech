import type { ChartsData } from "@/lib/charts";

export type SchoolMetric = {
  id: string;
  nome: string;
  plano: string;
  onboarding_finalizado: boolean;
  progresso_onboarding: number;
  alunos_ativos: number;
  turmas: number;
  ultimo_acesso: string | null;
};

export type GlobalDashboardData = {
  escolas?: number;
  usuarios?: number;
  matriculas?: number;
  financeiro?: number;
};

/** Optional dashboard readers must never throw before the allSettled boundary.
 * Authorization is established before these factories run; missing server-only
 * credentials make individual indicators unavailable, not the whole workspace.
 */
export async function deferDashboardRead<T>(read: () => T): Promise<Awaited<T>> {
  return await read();
}

export function exactCount(result: { count: number | null; error: unknown } | undefined): number | undefined {
  const count = result?.count;
  return !result?.error && typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}

export function countValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function parseSchools(data: unknown, expected: number | undefined): SchoolMetric[] | undefined {
  if (!Array.isArray(data) || expected === undefined || data.length !== expected) return;
  const seen = new Set<string>();
  const schools: SchoolMetric[] = [];
  for (const value of data) {
    const row = record(value);
    if (!row || typeof row.id !== "string" || !row.id || seen.has(row.id)
      || typeof row.nome !== "string" || typeof row.plano !== "string"
      || typeof row.onboarding_finalizado !== "boolean"
      || (row.ultimo_acesso !== null && (typeof row.ultimo_acesso !== "string" || !Number.isFinite(Date.parse(row.ultimo_acesso))))) return;
    const alunos = countValue(row.alunos_ativos);
    const turmas = countValue(row.turmas);
    const progress = countValue(row.progresso_onboarding);
    if (alunos === undefined || turmas === undefined || progress === undefined || progress > 100) return;
    seen.add(row.id);
    schools.push({ id: row.id, nome: row.nome, plano: row.plano, onboarding_finalizado: row.onboarding_finalizado,
      progresso_onboarding: progress, alunos_ativos: alunos, turmas, ultimo_acesso: row.ultimo_acesso });
  }
  return schools;
}

export function sumCounts(values: number[]): number | undefined {
  let total = 0;
  for (const value of values) {
    if (countValue(value) === undefined) return;
    total += value;
    if (!Number.isSafeInteger(total)) return;
  }
  return total;
}

export function parsePaymentStatuses(data: unknown, expected: number | undefined): ChartsData | undefined {
  if (!Array.isArray(data) || expected === undefined || data.length !== expected) return;
  const grouped = new Map<string, number>();
  for (const value of data) {
    const row = record(value);
    if (!row || typeof row.status !== "string" || !row.status.trim()) return;
    const count = countValue(row.total);
    if (count === undefined) return;
    const sum = sumCounts([grouped.get(row.status) ?? 0, count]);
    if (sum === undefined) return;
    grouped.set(row.status, sum);
  }
  const total = sumCounts([...grouped.values()]);
  if (total === undefined) return;
  return {
    pagamentos: [...grouped].map(([status, total]) => ({ status, total })),
    eficiencia: total > 0 ? Math.round((grouped.get("pago") ?? 0) / total * 1000) / 10 : undefined,
  };
}

export const metricLabel = (value: number | undefined, suffix = "") =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? new Intl.NumberFormat("pt-AO").format(value) + suffix : "—";

export function parseOutboxSummary(data: unknown, now: number): Record<string, { total: number; oldest_age_minutes: number | null }> | undefined {
  if (!Array.isArray(data) || !Number.isFinite(now)) return;
  const result: Record<string, { total: number; oldest_age_minutes: number | null }> = Object.create(null);
  const known = new Set(["pending", "processing", "sent", "failed", "dead"]);
  for (const value of data) {
    const row = record(value);
    if (!row || typeof row.status !== "string" || !known.has(row.status) || Object.prototype.hasOwnProperty.call(result, row.status)) return;
    const total = countValue(row.total);
    if (total === undefined) return;
    const oldest = typeof row.oldest === "string" ? Date.parse(row.oldest) : NaN;
    if (total > 0 && !Number.isFinite(oldest)) return;
    result[row.status] = { total, oldest_age_minutes: Number.isFinite(oldest) ? Math.max(0, Math.floor((now - oldest) / 60000)) : null };
  }
  return result;
}
