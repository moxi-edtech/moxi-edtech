/** Validade da reabertura escolhida por quem aprova, no acto.
 * Presets 1h/4h/24h ou data/hora própria. Limites declarados:
 * mínimo 15 minutos, máximo 7 dias — autonomia da escola dentro de
 * uma janela que não deixa a pauta aberta indefinidamente. */
export const REOPENING_PRESET_HOURS = [1, 4, 24] as const;
export const REOPENING_MIN_MINUTES = 15;
export const REOPENING_MAX_DAYS = 7;
export type ReopeningValidity =
  | { tipo: "preset"; horas: (typeof REOPENING_PRESET_HOURS)[number] }
  | { tipo: "ate"; expiraEm: string };
export function resolveReopeningExpiry(v: ReopeningValidity, now = new Date()): Date | null {
  if (v.tipo === "preset") {
    if (!(REOPENING_PRESET_HOURS as readonly number[]).includes(v.horas)) return null;
    return new Date(now.getTime() + v.horas * 3600_000);
  }
  const t = Date.parse(v.expiraEm);
  if (!Number.isFinite(t)) return null;
  if (t < now.getTime() + REOPENING_MIN_MINUTES * 60_000) return null;
  if (t > now.getTime() + REOPENING_MAX_DAYS * 24 * 3600_000) return null;
  return new Date(t);
}
export const REOPENING_VALIDITY_ERROR =
  "Escolha a validade: 1 hora, 4 horas, 24 horas ou uma data/hora entre 15 minutos e 7 dias.";
/** datetime-local (hora de Luanda, UTC+1 sem horário de verão) -> ISO UTC. */
export function luandaLocalToIso(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 1, +m[5]);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
export function formatExpiryLuanda(iso: string | null | undefined): string | null {
  if (!iso || !Number.isFinite(Date.parse(iso))) return null;
  return new Intl.DateTimeFormat("pt-AO", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Luanda" }).format(new Date(iso));
}
