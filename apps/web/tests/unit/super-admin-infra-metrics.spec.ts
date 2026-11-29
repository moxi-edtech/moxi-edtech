import assert from "node:assert/strict";
import test from "node:test";
import { configuredLimit, quotaUsage, metricInteger } from "../../src/lib/super-admin/infra-metrics";
test("no default provider quota, no fake zero, over-quota values stay visible", () => {
  for (const value of [undefined,"","0","-1","free","Infinity","1e9"]) assert.equal(configuredLimit(value),null);
  assert.equal(configuredLimit("512.5"),512.5);
  assert.equal(quotaUsage(100,null),null);
  assert.equal(quotaUsage(120,100),120);
  assert.equal(quotaUsage(0,100),0);
  assert.equal(metricInteger("42"),42);
  assert.throws(()=>metricInteger(null));
  assert.throws(()=>metricInteger("9007199254740992"));
});
