/** Capacity is not inferred from the provider's historical free-tier defaults. */
export function configuredLimit(value: string | undefined): number | null {
  if (!value || !/^\d+(?:\.\d+)?$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}
export function quotaUsage(used: number, limit: number | null): number | null {
  return typeof limit === "number" && Number.isFinite(limit) && limit > 0 && Number.isFinite(used) && used >= 0 ? used / limit * 100 : null;
}
export function metricInteger(value: unknown): number {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw new Error("INVALID_INFRA_METRIC");
  return n;
}
