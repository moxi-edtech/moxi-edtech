import type { FiscalIssueRequest } from "./types";

/**
 * Snapshot written by public.fiscal_payment_admit_sandbox: one settled school payment,
 * classified by a published tax rule. The amounts were computed in PostgreSQL; this parser
 * only verifies them (integers, never floating point) and refuses anything it does not know.
 */
export const SCHOOL_PAYMENT_CONTRACT = "school-payment-v1";

type Row = {
  readonly operationId: string;
  readonly idempotencyKey: string;
  readonly documentType: string;
  readonly payload: unknown;
};

const BASE_KEYS = ["contractVersion", "issueDate", "currency", "customer", "lines", "expectedNet", "expectedTax", "expectedTotal"];
const CREDIT_KEYS = ["originalDocumentId", "originalDocumentNumber", "creditReason"];
const LINE_KEYS = ["serviceKey", "description", "quantity", "unitPrice", "taxRate", "taxRuleId", "legalBasis"];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function hasExactly(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
}
function text(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= limit && value.trim() === value;
}
function calendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
/** Decimal string to an integer scaled by 10^scale, or null when it has any other shape. */
function scaled(value: unknown, minScale: number, scale: number): bigint | null {
  if (typeof value !== "string") return null;
  const match = /^(0|[1-9]\d{0,14})\.(\d+)$/.exec(value);
  if (!match || match[2].length < minScale || match[2].length > scale) return null;
  return BigInt(match[1] + match[2].padEnd(scale, "0"));
}

export function parseSchoolPaymentRequest(row: Row): FiscalIssueRequest | null {
  const p = row.payload;
  const isCredit = row.documentType === "NC";
  if (!isCredit && row.documentType !== "FR") return null;
  if (!record(p) || !hasExactly(p, isCredit ? [...BASE_KEYS, ...CREDIT_KEYS] : BASE_KEYS)) return null;
  if (p.contractVersion !== SCHOOL_PAYMENT_CONTRACT || p.currency !== "AOA" || !calendarDate(p.issueDate)) return null;
  if (!text(row.operationId, 128) || !text(row.idempotencyKey, 200)) return null;
  if (isCredit && (!text(p.originalDocumentId, 200) || !text(p.originalDocumentNumber, 200) || !text(p.creditReason, 500))) return null;

  const { customer } = p;
  if (!record(customer) || !hasExactly(customer, ["name", "nif"]) || !text(customer.name, 200) || !text(customer.nif, 32)) return null;

  // One payment is one line. Several lines would need a rounding rule that nobody has approved yet.
  if (!Array.isArray(p.lines) || p.lines.length !== 1) return null;
  const line: unknown = p.lines[0];
  if (!record(line)) return null;
  const rate = scaled(line.taxRate, 2, 2);
  if (rate === null || rate > BigInt(10000)) return null;
  const exempt = rate === BigInt(0);
  if (!hasExactly(line, exempt ? [...LINE_KEYS, "exemptionCode"] : LINE_KEYS)) return null;
  if (exempt && (typeof line.exemptionCode !== "string" || !/^M\d{2}$/.test(line.exemptionCode))) return null;
  if (!text(line.serviceKey, 200) || !text(line.description, 500) || !text(line.legalBasis, 500) ||
      typeof line.taxRuleId !== "string" || !UUID.test(line.taxRuleId) || line.quantity !== "1") return null;

  const net = scaled(p.expectedNet, 2, 2);
  const tax = scaled(p.expectedTax, 2, 2);
  const total = scaled(p.expectedTotal, 2, 2);
  const unit = scaled(line.unitPrice, 2, 6);
  if (net === null || tax === null || total === null || unit === null) return null;
  if (net <= BigInt(0) || net + tax !== total || (exempt && tax !== BigInt(0))) return null;
  // Rounded half up to the cent: unit (10^-6) gives the net, and with tax the exact amount received.
  const half = (value: bigint, divisor: bigint) => (value + divisor / BigInt(2)) / divisor;
  if (half(unit, BigInt(10_000)) !== net) return null;
  if (half(unit * (BigInt(10_000) + rate), BigInt(100_000_000)) !== total) return null;

  return {
    operationId: row.operationId,
    idempotencyKey: row.idempotencyKey,
    documentType: isCredit ? "NC" : "FR",
    issueDate: p.issueDate,
    currency: "AOA",
    customer: { name: customer.name, nif: customer.nif },
    lines: [{
      description: line.description, quantity: "1", unitPrice: line.unitPrice as string, taxRate: line.taxRate as string,
      ...(exempt ? { exemptionCode: line.exemptionCode as string } : {}),
    }],
    expectedTotal: p.expectedTotal as string,
    ...(isCredit ? { originalDocumentId: p.originalDocumentId as string } : {}),
  };
}
