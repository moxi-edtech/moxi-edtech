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

 test("accepts explicit fixed-term calendar and rejects impossible dates or trial overlap", () => {
 const c={inicio:"2026-12-05",meses:12,primeiro_vencimento:"2026-12-05"};
 assert.equal(readCommercialTerms({...terms,dias_teste:0,calendario_contrato:c})?.calendario_contrato?.meses,12);
 assert.equal(readCommercialTerms({...terms,calendario_contrato:c}),null);
 for (const invalid of [{...c,inicio:"2026-02-30"},{...c,meses:0},{...c,primeiro_vencimento:"2027-12-05"}]) {
   assert.equal(readCommercialTerms({...terms,dias_teste:0,calendario_contrato:invalid}),null);
 }
});
