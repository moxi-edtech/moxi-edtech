import assert from "node:assert/strict";
import test from "node:test";
import { parseBillingSummary } from "../../src/lib/super-admin/billing-summary";
import { parseHealthQueue, queueStatus } from "../../src/lib/super-admin/health-queue";
test("billing presentation uses the canonical report and distinguishes unavailable from zero", () => {
  const row = { mrr:1700,schools:2,conflicts:0,received:50,receiptConflicts:0,activeContracts:2,pendingContracts:1,overdueContracts:0,invalidActiveContracts:0,duplicateActiveSchools:0 };
  assert.deepEqual(parseBillingSummary(row),{mrrKz:1700,activeContracts:2,pendingContracts:1,overdueContracts:0,invalidActiveContracts:0,duplicateActiveSchools:0});
  assert.equal(parseBillingSummary({...row,mrr:0})?.mrrKz,0);
  assert.equal(parseBillingSummary({...row,mrr:null,duplicateActiveSchools:1})?.mrrKz,null);
  assert.equal(parseBillingSummary({...row,duplicateActiveSchools:1}),null);
  assert.equal(parseBillingSummary({mrr:1700}),null);
});
test("queue data unavailable is not healthy; dead and failed distinct", () => {
  assert.equal(queueStatus(parseHealthQueue(null)),"unknown");
  assert.equal(queueStatus(parseHealthQueue({failed:{total:null,oldest_age_minutes:10}})),"unknown");
  assert.equal(queueStatus(parseHealthQueue({})),"healthy");
  const q = parseHealthQueue({failed:{total:2,oldest_age_minutes:10},dead:{total:1,oldest_age_minutes:5}});
  assert.equal(q?.failed,2); assert.equal(q?.dead,1); assert.equal(queueStatus(q),"critical");
});
