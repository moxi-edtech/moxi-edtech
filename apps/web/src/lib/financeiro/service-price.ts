import { decimal } from "./price-rule-form";
export const MAX_SERVICE_PRICE = 99999999999.99;
export const parseServicePrice = (raw: string | number) => decimal(String(raw), 0, MAX_SERVICE_PRICE);
export const isServicePrice = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_SERVICE_PRICE &&
  Math.abs(value * 100 - Math.round(value * 100)) <= 0.001;
