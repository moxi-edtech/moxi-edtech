import type { FiscalIssueRequest } from "./types";

/**
 * Internal, versioned school snapshot — NOT the Ulemo wire format.
 * Only verified tuition services are in scope. Never infer M21 from a payment,
 * a description, 0% VAT or school membership. The trusted producer must verify
 * the institution, individual service, evidence and prior-invoice state before
 * admitting this snapshot. Until that producer exists, this is sandbox-only.
 */
export const SCHOOL_M21_CONTRACT = "school-m21-v1";
export const SCHOOL_M21_IRPS_CONTRACT = "school-m21-v2";
export const SCHOOL_M21_SPONSOR_CONTRACT = "school-m21-v3";
export const SCHOOL_M21_LEGAL_BASIS = "CIVA_ART12_1_L";

type Row = {
  readonly operationId: string;
  readonly idempotencyKey: string;
  readonly documentType: string;
  readonly empresaId?: string;
  readonly payload: unknown;
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every(k => keys.includes(k)) && keys.every(k => Object.prototype.hasOwnProperty.call(value, k));
}
function text(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= limit && value.trim() === value;
}
function date(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function cents(value: unknown): bigint | null {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,14})\.\d{2}$/.test(value)) return null;
  return BigInt(value.replace(".", ""));
}

/** Fail closed on unknown versions, partial payments, unidentified customers,
 * unsupported service types, incorrect totals and unconfirmed eligibility.
 * Tax mapping is derived, not supplied by the caller.
 */
export function parseSchoolM21Request(row: Row): FiscalIssueRequest | null {
  const p = row.payload;
  if (!record(p) || !exactKeys(p, [
    "contractVersion", "empresaId", "eligibility", "event", "previouslyInvoiced",
    "issueDate", "currency", "customer", "lines", "expectedTotal", "payment",
  ])) return null;
  const sponsorContract = p.contractVersion === SCHOOL_M21_SPONSOR_CONTRACT;
  const identifiedAcquirer = sponsorContract || p.contractVersion === SCHOOL_M21_IRPS_CONTRACT;
  if ((!identifiedAcquirer && p.contractVersion !== SCHOOL_M21_CONTRACT) || !text(row.empresaId, 128) || p.empresaId !== row.empresaId ||
      !text(row.operationId, 128) || !text(row.idempotencyKey, 200)) return null;
  if (!date(p.issueDate) || p.currency !== "AOA" || p.previouslyInvoiced !== false) return null;
  const eligibility = p.eligibility;
  if (!record(eligibility) || !exactKeys(eligibility, ["legalBasis", "recognitionReference", "verified"]) ||
      eligibility.legalBasis !== SCHOOL_M21_LEGAL_BASIS || eligibility.verified !== true ||
      !text(eligibility.recognitionReference, 200)) return null;
  const customer = p.customer;
  if (!record(customer) || !exactKeys(customer, identifiedAcquirer
        ? (sponsorContract
          ? ["name", "nif", "country", "partyReference", "identityVerificationReference", "role", "entityKind"]
          : ["name", "nif", "country", "personReference", "identityVerificationReference", "role"])
        : ["name", "nif"]) || !text(customer.name, 200) ||
      /^consumidor\s+final$/i.test(customer.name) ||
      (customer.nif !== null && (!text(customer.nif, 32) || customer.nif === "999999999"))) return null;
  // V2 is the identified domestic natural-person acquirer path, not a claim
  // that IRPS deduction is guaranteed. The producer must verify the actual NIF,
  // legal responsibility and tenant-scoped enrolment/charge references.
  // Keep v1 readable for existing sandbox snapshots; never upgrade it implicitly.
  const partyReference = sponsorContract ? customer.partyReference : customer.personReference;
  if (identifiedAcquirer && (
    !text(customer.nif, 32) || !/^[A-Z0-9]+$/.test(customer.nif) || !/\d/.test(customer.nif) ||
    /^(?:0+|9+)$/.test(customer.nif) || customer.country !== "AO" ||
    !text(partyReference, 200) || !text(customer.identityVerificationReference, 200) ||
    (customer.role !== "responsible_person" && customer.role !== "self" &&
      !(sponsorContract && customer.role === "sponsor")) ||
    (sponsorContract && (
      (customer.entityKind !== "person" && customer.entityKind !== "organization") ||
      (customer.entityKind === "organization" && customer.role !== "sponsor")
    ))
  )) return null;
  const total = cents(p.expectedTotal);
  if (total === null || total <= BigInt(0) || typeof p.expectedTotal !== "string") return null;

  const documentType = p.event === "service_performed_unpaid" ? "FT"
    : p.event === "service_performed_and_fully_paid" ? "FR" : null;
  if (!documentType || row.documentType !== documentType) return null;
  if (documentType === "FT") {
    if (p.payment !== null) return null;
  } else {
    const payment = p.payment;
    if (!record(payment) || !exactKeys(payment, ["reference", "amount"]) ||
        !text(payment.reference, 200) || cents(payment.amount) !== total) return null;
  }

  if (!Array.isArray(p.lines) || p.lines.length === 0 || p.lines.length > 200) return null;
  const lines: FiscalIssueRequest["lines"][number][] = [];
  const serviceRefs = new Set<string>();
  let sum = BigInt(0);
  for (const line of p.lines) {
    if (!record(line) || !exactKeys(line, identifiedAcquirer
          ? ["serviceKind", "serviceReference", "classificationReference", "description", "quantity", "unitPrice",
              "studentPersonReference", sponsorContract ? "acquirerReference" : "acquirerPersonReference", "responsibilityReference"]
          : ["serviceKind", "serviceReference", "classificationReference", "description", "quantity", "unitPrice"]) ||
        line.serviceKind !== "tuition" || !text(line.serviceReference, 200) ||
        !text(line.classificationReference, 200) || !text(line.description, 500) ||
        typeof line.quantity !== "string" || !/^[1-9]\d{0,4}$/.test(line.quantity) ||
        typeof line.unitPrice !== "string") return null;
    if (identifiedAcquirer && (
      !text(line.studentPersonReference, 200) || !text(line.responsibilityReference, 200) ||
      (sponsorContract ? line.acquirerReference : line.acquirerPersonReference) !== partyReference ||
      (customer.role === "self"
        ? line.studentPersonReference !== partyReference
        : line.studentPersonReference === partyReference)
    )) return null;
    const unit = cents(line.unitPrice);
    if (unit === null || unit <= BigInt(0) || serviceRefs.has(line.serviceReference)) return null;
    serviceRefs.add(line.serviceReference);
    sum += BigInt(line.quantity) * unit;
    lines.push({ description: line.description, quantity: line.quantity, unitPrice: line.unitPrice, taxRate: "0", exemptionCode: "M21" });
  }
  if (sum !== total) return null;
  return {
    operationId: row.operationId, idempotencyKey: row.idempotencyKey, documentType,
    issueDate: p.issueDate, currency: "AOA", customer: { name: customer.name, nif: customer.nif as string | null },
    lines, expectedTotal: p.expectedTotal,
  };
}
