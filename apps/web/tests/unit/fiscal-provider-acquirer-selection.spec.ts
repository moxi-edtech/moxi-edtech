import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeAcquirerDeclaration } from "../../src/lib/fiscal/providers/acquirer-selection";
import { parseSchoolM21Request } from "../../src/lib/fiscal/providers/school-m21";

test("normalizes a third party or organization without treating it as guardian", () => {
  assert.deepEqual(normalizeAcquirerDeclaration({ kind: "person", role: "sponsor", name: "  Tio  QA ", nif: "123456789la123" }),
    { kind: "person", role: "sponsor", name: "Tio QA", nif: "123456789LA123" });
  assert.ok(normalizeAcquirerDeclaration({ kind: "organization", role: "sponsor", name: "Empresa QA", nif: "1234567890" }));
  assert.equal(normalizeAcquirerDeclaration({ kind: "organization", role: "self", name: "Empresa QA", nif: "1234567890" }), null);
  for (const nif of ["", "999999999", "000000000", "ABC", "123-456"]) {
    assert.equal(normalizeAcquirerDeclaration({ kind: "person", role: "sponsor", name: "QA", nif }), null);
  }
});

const row = { empresaId: "company-a", operationId: "op", idempotencyKey: "key", documentType: "FT" };
const payload = {
  contractVersion: "school-m21-v3", empresaId: "company-a",
  eligibility: { legalBasis: "CIVA_ART12_1_L", recognitionReference: "recognized", verified: true },
  event: "service_performed_unpaid", previouslyInvoiced: false, issueDate: "2027-01-05", currency: "AOA",
  customer: { name: "Empresa QA", nif: "1234567890", country: "AO", partyReference: "sponsor-a",
    identityVerificationReference: "identity-proof", role: "sponsor", entityKind: "organization" },
  lines: [{ serviceKind: "tuition", serviceReference: "tuition-jan", classificationReference: "rule",
    description: "Propina Janeiro", quantity: "1", unitPrice: "5000.00", studentPersonReference: "student-a",
    acquirerReference: "sponsor-a", responsibilityReference: "sponsor-agreement" }],
  expectedTotal: "5000.00", payment: null,
};
test("V3 supports an organization or individual sponsoring tuition; never sends student reference", () => {
  const request = parseSchoolM21Request({ ...row, payload });
  assert.ok(request);
  assert.deepEqual(request.customer, { name: "Empresa QA", nif: "1234567890" });
  assert.equal(request.lines[0].exemptionCode, "M21");
  assert.equal("studentPersonReference" in request.lines[0], false);
  assert.ok(parseSchoolM21Request({ ...row, payload: { ...payload, customer: { ...payload.customer, entityKind: "person" } } }));
});
test("V3 rejects a forged sponsor link, cross-company, self-organization and v2 downgrade", () => {
  for (const invalid of [
    { ...payload, empresaId: "company-b" },
    { ...payload, customer: { ...payload.customer, role: "self" } },
    { ...payload, customer: { ...payload.customer, identityVerificationReference: "" } },
    { ...payload, lines: [{ ...payload.lines[0], acquirerReference: "different" }] },
    { ...payload, lines: [{ ...payload.lines[0], responsibilityReference: "" }] },
    { ...payload, contractVersion: "school-m21-v2" },
  ]) assert.equal(parseSchoolM21Request({ ...row, payload: invalid }), null);
});
