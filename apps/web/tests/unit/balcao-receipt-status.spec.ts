import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { getBalcaoReceiptPaymentId, resolveBalcaoReceipt } from "../../src/lib/financeiro/balcao-receipt-status";

const printUrl = "/secretaria/documentos/9a1b71ea-c4c4-4c36-a9c7-fe39d0dafabc/recibo/print";

test("an issued receipt can be opened via its existing internal print URL", () => {
  assert.deepEqual(resolveBalcaoReceipt({ ok: true, print_url: printUrl }), { state: "available", url: printUrl });
});

test("a missing or failed receipt has no open action", () => {
  for (const receipt of [undefined, { ok: false, print_url: printUrl }, { ok: true, print_url: null }]) {
    assert.deepEqual(resolveBalcaoReceipt(receipt), { state: "unavailable", url: null });
  }
});

test("arbitrary and cross-origin links are not offered as receipt actions", () => {
  for (const print_url of ["https://example.com" + printUrl, "/" + printUrl, "/secretaria/documentos/../recibo/print", " " + printUrl]) {
    assert.deepEqual(resolveBalcaoReceipt({ ok: true, print_url }), { state: "unavailable", url: null });
  }
});

test("Balcão separates the receipt from verified settlement and preserves the print fallback", () => {
  const source = readFileSync(
    new URL("../../src/components/secretaria/BalcaoAtendimento.tsx", import.meta.url), "utf8",
  );
  assert.match(source, /const verified = await onSuccess\(\);[\s\S]*?if \(!verified\)[\s\S]*?return true;[\s\S]*?if \(settlement\.state === "settled"\) \{\s*setReceiptNotice/);
  assert.match(source, /receiptNotice\?\.scope === receiptScope/);
  assert.match(source, /if \(!impressao\.ok\) \{\s*setPrintQueue/);
  assert.match(source, /Recibo indisponível\. Consulte o histórico financeiro sem voltar a cobrar/);
});

test("receipt recovery uses only a committed payment UUID", () => {
  const id = "9a1b71ea-c4c4-4c36-a9c7-fe39d0dafabc";
  assert.equal(getBalcaoReceiptPaymentId({ data: { id } }), id);
  for (const payload of [null, {}, { data: null }, { data: { id: "invalid" } }, { aluno_id: id }]) {
    assert.equal(getBalcaoReceiptPaymentId(payload), null);
  }
});
test("receipt lookup is read-only, scoped and cancellable", () => {
  const source = readFileSync(new URL("../../src/components/secretaria/BalcaoAtendimento.tsx", import.meta.url), "utf8");
  const recovery = source.slice(source.indexOf("const recoverReceipt ="), source.indexOf("const saveBillingWindow ="));
  assert.match(recovery, /findIssuedOperationalReceiptByPayment\(notice.paymentId/);
  assert.match(recovery, /escolaId, signal: controller.signal, attempts: 3/);
  assert.match(recovery, /current === notice/);
  assert.doesNotMatch(recovery, /method: "POST"|pagamentos\/processar/);
});
