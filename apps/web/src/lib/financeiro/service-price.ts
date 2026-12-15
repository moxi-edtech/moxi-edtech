import { decimal } from "./price-rule-form";
export const MAX_SERVICE_PRICE = 99999999999.99;
export const parseServicePrice = (raw: string | number) => decimal(String(raw), 0, MAX_SERVICE_PRICE);
export const isServicePrice = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_SERVICE_PRICE &&
  Math.abs(value * 100 - Math.round(value * 100)) <= 0.001;

/** A transition to free needs explicit confirmation; already-free is not one. */
export const isFreePriceTransition = (previous: number | null | undefined, next: number | null) =>
  next === 0 && Number(previous ?? 0) !== 0;
export function freePriceTransitions<T extends { id: string; valor_base: number | null }>(
  items: readonly T[], drafts: Record<string, string>,
): T[] {
  return items.filter((item) => isFreePriceTransition(item.valor_base, parseServicePrice(drafts[item.id] ?? item.valor_base ?? 0)));
}
