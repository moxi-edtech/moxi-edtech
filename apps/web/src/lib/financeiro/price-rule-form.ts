export type PriceRuleField = "propina" | "matricula" | "confirmacao" | "dia" | "multa";
export type PriceRuleValues = Record<PriceRuleField, string>;
export const rawPriceValue = (n: number | null | undefined) => n == null ? "" : String(n);

export function decimal(value: string, min: number, max = Number.MAX_SAFE_INTEGER) {
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(value.trim())) return null;
  const n = Number(value.replace(",", "."));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

/** Explicit contextual navigation must never silently select a different year. */
export function selectPriceSession(sessions: readonly {id:string;status?:string|null}[], requested: string | null | undefined) {
  if(requested!==null&&requested!==undefined) return sessions.find(s=>s.id===requested)?.id??"";
  return sessions.find(s=>s.status==="ativa")?.id??sessions[0]?.id??"";
}
