import test from "node:test";
import assert from "node:assert/strict";
import { readBillingBankDetails } from "../../src/lib/billing/bank-details";

test("only exposes configured bank details, never substitutes sample values", () => {
  const row = { banco: " Banco de teste ", titular_conta: " Titular de teste ", iban: " TEST-IBAN ", numero_conta: "", kwik_chave: "", notas_internas: "not public" };
  assert.deepEqual(readBillingBankDetails(row), { banco: "Banco de teste", titular_conta: "Titular de teste", iban: "TEST-IBAN", numero_conta: "", kwik_chave: "" });
  for (const invalid of [null, {}, { ...row, iban: "" }, { ...row, titular_conta: "" }]) assert.equal(readBillingBankDetails(invalid), null);
});
