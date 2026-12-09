export type PriceRuleField = "propina" | "matricula" | "confirmacao" | "dia" | "multa";
export type PriceRuleValues = Record<PriceRuleField, string>;
export const rawPriceValue = (n: number | null | undefined) => n == null ? "" : String(n);

export function decimal(value: string, min: number, max = Number.MAX_SAFE_INTEGER) {
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(value.trim())) return null;
  const n = Number(value.replace(",", "."));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}
