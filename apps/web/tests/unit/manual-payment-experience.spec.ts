import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { proofExtension,storedProofPath,billingProofLocator } from "../../src/lib/financeiro/manual-proof";
import { registeredPaymentEmail } from "../../src/lib/financeiro/manual-email";

test("manual proof accepts only matching supported file signatures",()=>{
  assert.equal(proofExtension("application/pdf",new Uint8Array([37,80,68,70,45])),"pdf");
  assert.equal(proofExtension("image/png",new Uint8Array([137,80,78,71,13,10,26,10])),"png");
  assert.equal(proofExtension("image/jpeg",new Uint8Array([255,216,255])),"jpg");
  assert.equal(proofExtension("application/pdf",new Uint8Array([60,115,99,114])) ,null);
  assert.equal(proofExtension("text/html",new Uint8Array([37,80,68,70,45])),null);
});
test("proof renewal is restricted to configured storage origin, school and student",()=>{
  const base="https://project.supabase.co", prefix=base+"/storage/v1/object/sign/billing-proofs/";
  assert.equal(storedProofPath(prefix+"school/student/consolidado/file.pdf?token=expired",base,"school","student"),"school/student/consolidado/file.pdf");
  assert.equal(storedProofPath(prefix+"school/other/file.pdf",base,"school","student"),null);
  assert.equal(storedProofPath(prefix+"other/student/file.pdf",base,"school","student"),null);
  assert.equal(storedProofPath("https://evil.example/storage/v1/object/sign/billing-proofs/school/student/file.pdf",base,"school","student"),null);
  assert.equal(storedProofPath(prefix+"school/student/%2e%2e%2fother/file.pdf",base,"school","student"),null);
});
test("confirmation email skips synthetic and malformed addresses and uses registered fallback",()=>{
  assert.equal(registeredPaymentEmail("aluno_001@escola.ao", "guardian@domain.ao"),"guardian@domain.ao");
  assert.equal(registeredPaymentEmail("bad email", "a@example.com"),null);
  assert.equal(registeredPaymentEmail("  Student@Domain.ao "),"student@domain.ao");
  assert.equal(registeredPaymentEmail("x@placeholder.invalid"),null);
});
test("gateway stays explicitly opt-in in both payment surfaces; SMS is absent from manual migration",()=>{
  for(const path of ["components/aluno/tabs/TabFinanceiro.tsx","components/aluno/layout/ServicePaymentDrawer.tsx"]){
    const code=readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
    assert.match(code,/NEXT_PUBLIC_KLASSE_PORTAL_GATEWAY_ENABLED === "true"/);
    assert.match(code,/PORTAL_GATEWAY_ENABLED &&[^\n]*<StudentAppyPayButton/);
  }
  const sql=readFileSync(new URL("../../../../supabase/migrations/20280109000000_manual_payment_receiving_v2.sql",import.meta.url),"utf8");
  assert.match(sql,/financeiro_propina_validada_email/);
  assert.doesNotMatch(sql,/capture_sms|sms_queue|klasse_connect_private/);
  assert.match(sql,/security_invoker = true/);
  assert.match(sql,/PARTITION BY escola_id,aluno_id,tipo_entidade,operation_key/);
});

test("manual proof retry stays separate from another transfer, including tuition batches", () => {
  const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  const tuition = read("components/aluno/financeiro-portal/PaymentDrawer.tsx");
  const finance = read("components/aluno/tabs/TabFinanceiro.tsx");
  const service = read("components/aluno/layout/ServicePaymentDrawer.tsx");
  for (const code of [tuition, service]) {
    assert.match(code, /Reenviar comprovativo/);
    assert.match(code, /Não voltes a transferir/);
    assert.match(code, /retry \?[^\n]+: [^\n]*<ManualBankDetails/);
  }
  assert.match(tuition, /mensalidades\.every\(item => Boolean\(item\.comprovativo_rejeitado\)\)/);
  assert.match(finance, /selectedForRetry \? "Reenviar comprovativo"/);
});

test("financial admin has a mobile queue and both school roles can open the proof without an embedded PDF", () => {
  const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  const queue = read("components/financeiro/FilaValidacaoPagamentos.tsx");
  const secretary = read("components/secretaria/PagamentosPendentesWindow.tsx");
  const preview = read("components/financeiro/ManualProofPreview.tsx");
  assert.match(queue, /<ul className="[^"]*lg:hidden" aria-label="Recebimentos por validar"/);
  for (const code of [queue, secretary]) {
    assert.match(code, /<ManualProofPreview payment=/);
    assert.doesNotMatch(code, /Depois da aprovação|não é extraída automaticamente/);
  }
  assert.match(preview, /href=\{href\} target="_blank"/);
  assert.doesNotMatch(preview, /<iframe|<embed|<object/);
});

test("the PDF link is inside the review modal and closing returns to the originating queue action", () => {
  const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  for (const path of ["components/financeiro/FilaValidacaoPagamentos.tsx", "components/secretaria/PagamentosPendentesWindow.tsx"]) {
    const code = read(path);
    assert.match(code, /reviewOpener\.current = opener/);
    assert.match(code, /onRestoreFocus=\{restoreReviewFocus\}/);
    assert.match(code, /opener\.focus\(\{ preventScroll: true \}\)/);
    assert.match(code, /Valor esperado[\s\S]*Valor declarado[\s\S]*<ManualProofPreview/);
    assert.doesNotMatch(code, /target="_blank"/);
  }
  assert.match(read("components/financeiro/ManualProofPreview.tsx"), /href=\{href\} target="_blank"/);
});


test("new proof references contain no bearer token and remain scope checked", () => {
  const base = "https://example.supabase.co";
  const locator = billingProofLocator(base,"school/student/consolidado/proof.pdf");
  assert.equal(new URL(locator).search, "");
  assert.equal(storedProofPath(locator,base,"school","student"),"school/student/consolidado/proof.pdf");
  assert.equal(storedProofPath(locator,base,"school","other"),null);
});
