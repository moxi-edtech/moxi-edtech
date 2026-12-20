import test from "node:test";
import assert from "node:assert/strict";
import { proofTimestamp, receivingDateTime } from "../../src/lib/financeiro/receiving-history";
import { documentPaymentState } from "../../src/lib/aluno/document-lifecycle";
test("proof timestamp is the RPC submission, not the creation or last modification",()=>{
 const first="2026-12-03T23:59:00+00:00", retry="2026-12-04T01:00:00Z";
 assert.equal(proofTimestamp({submitted_at:first,updated_at:retry}),first);
 assert.equal(proofTimestamp({submitted_at:first,comprovativo:{resubmitted_at:retry}}),retry);
 assert.equal(proofTimestamp({updated_at:retry}),null);
 assert.equal(proofTimestamp({submitted_at:"2026-12-03"}),null);
 assert.deepEqual(receivingDateTime(first),{date:"04/12/2026",time:"00:59"});
 assert.equal(receivingDateTime(null),null);
});
test("confirmation is separate from submission, and rejection is not confirmation",()=>{
 assert.equal(documentPaymentState({status:"settled"}),"confirmed");
 assert.equal(documentPaymentState({status:"pending",evidence_url:"private"}),"proof_review");
 assert.equal(documentPaymentState({status:"pending"}),"processing");
 assert.equal(documentPaymentState(null),"none");
});
