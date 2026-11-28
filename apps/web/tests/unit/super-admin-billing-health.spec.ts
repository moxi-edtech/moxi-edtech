import assert from "node:assert/strict";
import test from "node:test";
import { summarizeBilling } from "../../src/lib/super-admin/billing-summary";
import { parseHealthQueue, queueStatus } from "../../src/lib/super-admin/health-queue";
const now = Date.parse("2026-11-28T12:00:00Z");
const row = { escola_id:"fixture-a", status:"activa", ciclo:"mensal", valor_kz:1200, data_inicio:"2026-01-01T00:00:00Z", data_renovacao:"2027-01-01T00:00:00Z" };
test("MRR from actual contracts, including annual normalization, not cash", () => {
  const rows = [row,{...row, escola_id:"fixture-b", ciclo:"anual", valor_kz:6000},{...row, escola_id:"fixture-c", status:"pendente", valor_kz:9000}];
  assert.deepEqual(summarizeBilling(rows,3,now),{mrrKz:1700,activeContracts:2,pendingContracts:1,overdueContracts:0,invalidActiveContracts:0,duplicateActiveSchools:0});
  assert.equal(summarizeBilling(rows,4,now),null);
  assert.equal(summarizeBilling([row,row],2,now)?.mrrKz,null);
  assert.equal(summarizeBilling([{...row,valor_kz:0}],1,now)?.mrrKz,null);
  assert.equal(summarizeBilling([{...row,data_renovacao:"2026-11-27T00:00:00Z"}],1,now)?.overdueContracts,1);
  assert.equal(summarizeBilling([],0,now)?.mrrKz,0);
});
test("queue data unavailable is not healthy; dead and failed distinct", () => {
  assert.equal(queueStatus(parseHealthQueue(null)),"unknown");
  assert.equal(queueStatus(parseHealthQueue({failed:{total:null,oldest_age_minutes:10}})),"unknown");
  assert.equal(queueStatus(parseHealthQueue({})),"healthy");
  const q = parseHealthQueue({failed:{total:2,oldest_age_minutes:10},dead:{total:1,oldest_age_minutes:5}});
  assert.equal(q?.failed,2); assert.equal(q?.dead,1); assert.equal(queueStatus(q),"critical");
});
