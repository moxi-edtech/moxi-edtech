import assert from "node:assert/strict";
import { test } from "node:test";
import { canReleaseRejectedCheckout, checkoutNotWritten, isFiscalBatchValidationRejection, isFiscalSelectionRejectedBeforePayment } from "../../src/lib/financeiro/checkout-recovery";

const key = "aaaa0000-0000-4000-8000-000000000001";
const rejected = { ok: false, ...checkoutNotWritten(key) };
test("only a correlated first-attempt affirmative no-write result permits changing the checkout", () => {
  assert.equal(canReleaseRejectedCheckout({ key, attempts: 1 }, 409, rejected), true);
  assert.equal(canReleaseRejectedCheckout({ key, attempts: 1 }, 503, rejected), true);
  assert.deepEqual(checkoutNotWritten(key + ":0", key), checkoutNotWritten(key));
  assert.deepEqual(checkoutNotWritten("other", key), {});
  for (const status of [200, 500, 502, 504]) assert.equal(canReleaseRejectedCheckout({ key, attempts: 1 }, status, rejected), false);
  for (const body of [null, {}, { ok:false, code:"MONTH_OUTSIDE_ACADEMIC_YEAR" }, { ...rejected, checkout_key:"other" }, { ...rejected, ok:true }])
    assert.equal(canReleaseRejectedCheckout({ key, attempts:1 },409,body), false);
  // Once a response may have been lost, a rejection on retry is not proof
  // of the outcome of the previous attempt.
  assert.equal(canReleaseRejectedCheckout({ key, attempts:2 },409,rejected), false);
});
test("classification is explicit, not inferred from status or fiscal prefix", () => {
  assert.equal(isFiscalSelectionRejectedBeforePayment({ message:"FISCAL_ACQUIRER_INVALID", code:"22023" }), true);
  assert.equal(isFiscalSelectionRejectedBeforePayment({ message:"FISCAL_ACQUIRER_FORBIDDEN", code:"42501" }), true);
  assert.equal(isFiscalSelectionRejectedBeforePayment({ message:"FISCAL_ACQUIRER_NIF_CONFLICT", code:"23505" }), true);
  for (const error of [
    { message:"FISCAL_ACQUIRER_INVALID", code:"08006" },
    { message:"FISCAL_ACQUIRER_REPLAY_CONFLICT", code:"23505" },
    { message:"FISCAL_CHECKOUT_EXISTING_PAYMENT", code:"23505" },
    { message:"FISCAL_PAYMENT_LINK_CONFLICT", code:"23505" },
    { message:"FISCAL_PAYMENT_SCOPE_MISMATCH", code:"42501" },
    { message:"FISCAL_ACQUIRER_INVALID" },
  ]) assert.equal(isFiscalSelectionRejectedBeforePayment(error),false);
  assert.equal(isFiscalBatchValidationRejection({ok:false,code:"MONTH_OUTSIDE_ACADEMIC_YEAR"}), true);
  assert.equal(isFiscalBatchValidationRejection({ok:false,code:"ACADEMIC_ENTITY_NOT_FOUND"}), true);
  for (const code of ["PARTIAL_BATCH_REQUIRES_RECONCILIATION","IDEMPOTENCY_KEY_CONFLICT","UNKNOWN"])
    assert.equal(isFiscalBatchValidationRejection({ok:false,code}), false);
});

test("the existing QA build includes fiscal acquirer UI without enabling it in production or local builds", async () => {
  const { qaFiscalAcquirerBuildDefault } = await import("../../src/lib/fiscal/providers/sandbox-build");
  const qa = "https://hjmcxqchhqrjxdwrootk.supabase.co";
  assert.equal(qaFiscalAcquirerBuildDefault({ KLASSE_CF_TARGET: "homologacao", NEXT_PUBLIC_SUPABASE_URL: qa }), "1");
  assert.equal(qaFiscalAcquirerBuildDefault({ KLASSE_CF_TARGET: "homologacao", NEXT_PUBLIC_SUPABASE_URL: qa, NEXT_PUBLIC_FISCAL_ACQUIRER_SANDBOX: "0" }), "0");
  assert.equal(qaFiscalAcquirerBuildDefault({ KLASSE_CF_TARGET: "production", NEXT_PUBLIC_SUPABASE_URL: qa }), undefined);
  assert.equal(qaFiscalAcquirerBuildDefault({ KLASSE_CF_TARGET: "homologacao", NEXT_PUBLIC_SUPABASE_URL: "https://wjtifcpxxxotsbmvbgoq.supabase.co" }), undefined);
  assert.equal(qaFiscalAcquirerBuildDefault({ NEXT_PUBLIC_SUPABASE_URL: qa }), undefined);
});
