import test from "node:test";
import assert from "node:assert/strict";
import { commercialTermsSchema, readCommercialTerms } from "../../src/lib/crm/onboarding-commercial-terms";

const terms = { plano: "profissional", mensalidade_kz: 140000, taxa_ativacao_kz: 0, dias_teste: 15 };

test("supports an agreed plan and explicitly no activation fee or monthly charge", () => {
  assert.deepEqual(readCommercialTerms(terms), terms);
  assert.equal(readCommercialTerms({ ...terms, mensalidade_kz: 0 })?.mensalidade_kz, 0);
});

test("does not display invalid terms or internal data", () => {
  for (const corrupt of [null, { ...terms, plano: "unknown" }, { ...terms, taxa_ativacao_kz: -1 },
    { ...terms, mensalidade_kz: 1.5 }, { ...terms, dias_teste: 31 }, { ...terms, notas_internas: "não partilhar" }]) {
    assert.equal(readCommercialTerms(corrupt), null);
  }
  assert.equal(commercialTermsSchema.safeParse({ ...terms, mensalidade_kz: "140000" }).success, false);
});
