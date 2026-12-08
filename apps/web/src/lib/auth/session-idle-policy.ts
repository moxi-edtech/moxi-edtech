// A screen-lock preference, not an authorization or session-revocation policy.
export const IDLE_TIMEOUT_OPTIONS = [
  { label: "Desactivado", value: 0 },
  { label: "5 min", value: 5 },
  { label: "15 min", value: 15 },
  { label: "30 min", value: 30 },
  { label: "1 hora", value: 60 },
  { label: "4 horas", value: 240 },
] as const;

export function normalizeIdleTimeout(value: unknown): number {
  return typeof value === "number" && IDLE_TIMEOUT_OPTIONS.some(option => option.value === value)
    ? value
    : 0;
}

export function getAutoLockMs(value: unknown): number | null {
  const minutes = normalizeIdleTimeout(value);
  return minutes === 0 ? null : minutes * 60_000;
}
