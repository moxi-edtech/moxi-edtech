import test from "node:test";
import assert from "node:assert/strict";
import { proofSubmittedAt, receivingDateTime, manualHistoryDecision } from "../../src/lib/financeiro/manual-history";
import { documentPaymentState } from "../../src/lib/aluno/document-lifecycle";
test("proof timestamp is the RPC submission, not the creation or last modification",()=>{
 const first="2026-12-03T23:59:00+00:00", retry="2026-12-04T01:00:00Z";
 assert.equal(proofSubmittedAt({submitted_at:first,updated_at:retry}),first);
 assert.equal(proofSubmittedAt({submitted_at:first,comprovativo:{resubmitted_at:retry}}),retry);
 assert.equal(proofSubmittedAt({updated_at:retry}),null);
 assert.equal(proofSubmittedAt({submitted_at:"2026-12-03"}),null);
 assert.deepEqual(receivingDateTime(first),{date:"04/12/2026",time:"00:59"});
 assert.equal(receivingDateTime(null),null);
});
test("confirmation is separate from submission, and rejection is not confirmation",()=>{
 const first="2026-12-03T23:59:00Z", decided="2026-12-04T01:00:00Z";
 assert.equal(manualHistoryDecision("settled",{submitted_at:first},decided).decididoEm,decided);
 assert.equal(manualHistoryDecision("failed",{reject_reason:"Ilegível",validated_at:decided},null).estado,"rejected");
 assert.equal(manualHistoryDecision("failed",{},null).decididoEm,null);
 assert.equal(documentPaymentState({status:"settled"}),"confirmed");
 assert.equal(documentPaymentState({status:"pending",evidence_url:"private"}),"proof_review");
 assert.equal(documentPaymentState({status:"pending"}),"processing");
 assert.equal(documentPaymentState(null),"none");
});
