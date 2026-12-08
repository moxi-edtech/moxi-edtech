import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { billingEmailCopy } from "../../src/lib/billing/subscription-email";
import { buildSaasPaymentConfirmation } from "../../src/lib/billing/payment-confirmation-pdf";
test("billing email distinguishes charge, confirmation, rejection and renewal",()=>{
  assert.equal(billingEmailCopy("charge",{amount_kz:40000,due_on:"2026-12-05",milestone:0}).title,"A mensalidade vence hoje");
  assert.equal(billingEmailCopy("charge",{amount_kz:40000,due_on:"2026-12-05",milestone:-1}).title,"Mensalidade vencida");
  assert.match(billingEmailCopy("confirmed",{amount_kz:40000,reference:"KLS-TEST"}).message,/KLS-TEST/);
  assert.match(billingEmailCopy("rejected",{reason:"Valor incorrecto"}).message,/Valor incorrecto/);
  assert.match(billingEmailCopy("renewal",{contract_end:"2027-12-05"}).message,/05\/12\/2027/);
  assert.throws(()=>billingEmailCopy("charge",{amount_kz:40000,due_on:"2026-12-05",milestone:6}));
});
test("confirmation is a valid paginated PDF and refuses inconsistent totals",async()=>{
  const charge={due_on:"2026-12-05",period_end:"2027-01-04",amount_kz:40000};
  const d={reference:"KLS-TEST",payment_id:"test",school_name:"Colégio de teste",school_nif:null,plan:"profissional",method:"transferencia",amount_kz:2400000,paid_on:"2026-12-05",confirmed_at:"2026-12-05T12:00:00Z",charges:Array.from({length:60},()=>charge)};
  const bytes=await buildSaasPaymentConfirmation(d);
  const pdf=await PDFDocument.load(bytes);
  assert.ok(pdf.getPageCount()>1);
  await assert.rejects(()=>buildSaasPaymentConfirmation({...d,amount_kz:1}));
});
