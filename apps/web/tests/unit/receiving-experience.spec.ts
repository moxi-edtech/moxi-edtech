import test from "node:test";
import assert from "node:assert/strict";
import { buildDocumentProgress, rejectionMessage, type DocumentProgressInput } from "../../src/lib/financeiro/receiving-experience";
const base:DocumentProgressInput={requestId:"req",requestStatus:"pending",paymentRequired:true,paymentStatus:"proof_review",canIssue:false};
test("submission is not confirmation or access",()=>{
 const steps=buildDocumentProgress(base);
 assert.equal(steps.find(s=>s.id==="proof")?.state,"complete");
 assert.equal(steps.find(s=>s.id==="payment")?.label,"Comprovativo em verificação");
 assert.equal(steps.find(s=>s.id==="document")?.state,"waiting");
});
test("payment confirmed does not imply printable document",()=>{
 const steps=buildDocumentProgress({...base,paymentStatus:"confirmed",canIssue:true});
 assert.equal(steps.find(s=>s.id==="document")?.label,"A aguardar disponibilização");
 assert.equal(buildDocumentProgress({...base,paymentStatus:"confirmed",requestStatus:"granted",canIssue:false}).at(-1)?.label,"Pedido aprovado");
 assert.equal(buildDocumentProgress({...base,paymentStatus:"confirmed",requestStatus:"granted",canIssue:true}).at(-1)?.label,"Disponível para impressão");
});
test("free request has no artificial payment step",()=>{
 const steps=buildDocumentProgress({...base,paymentRequired:false,paymentStatus:"none",requestStatus:"granted",canIssue:true});
 assert.deepEqual(steps.map(s=>s.id),["request","document"]);
});
test("cancelled or rejected requests never grant access",()=>{
 for(const requestStatus of ["canceled","rejected"] as const) {
 const steps=buildDocumentProgress({...base,requestStatus,paymentStatus:"confirmed",canIssue:true});
 assert.equal(steps.at(-1)?.state,"error");
 }
});
test("missing dates and missing requests remain absent",()=>{
 assert.deepEqual(buildDocumentProgress({...base,requestId:null}),[]);
 const steps=buildDocumentProgress({...base,requestedAt:"2026-12-03",proofSubmittedAt:"invalid"});
 assert.equal(steps[0].at,null);
 assert.equal(steps[1].at,null);
});
test("rejection must be explicitly selected and other needs a reason",()=>{
 assert.equal(rejectionMessage("",""),null);
 assert.equal(rejectionMessage("other","  "),null);
 assert.equal(rejectionMessage("amount","  Diferença de valor  "),"Valor incorrecto — Diferença de valor");
 assert.equal(rejectionMessage("other","x".repeat(501)),null);
});
