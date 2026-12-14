import assert from "node:assert/strict";
import { test } from "node:test";
import { changeIdentityLifecycle } from "../../src/lib/institutional-access/identity-lifecycle.ts";
const command = { schoolId: "school", targetId: "target", action: "reactivate" as const, operationId: "retry-id", reason: "Authority reviewed" };
const reply = { school_id: "school", user_id: "target", action: "reactivate", authority_restored: false, reauthentication_required: true };
test("lifecycle preserves retry identity and never sends actor, role or snapshots", async () => {
  const calls: unknown[] = [];
  const client = { rpc: async (name: string, args: Record<string,unknown>) => { calls.push([name,args]); return {data:reply,error:null}; } };
  const result = await changeIdentityLifecycle(client,command);
  await changeIdentityLifecycle(client,command);
  assert.equal(result.authorityRestored,false);
  assert.deepEqual(calls[0], ["klasse_identity_lifecycle", {p_school:"school",p_target:"target",p_action:"reactivate",p_operation:"retry-id",p_reason:"Authority reviewed"}]);
  assert.deepEqual(calls[0],calls[1]);
});
test("lifecycle errors and mismatched responses cannot fall back to a legacy writer", async () => {
  for (const value of [null, {...reply,authority_restored:true},{...reply,user_id:"other"},{...reply,school_id:"other"},{...reply,reauthentication_required:false},{...reply,action:"suspend"}]) {
    await assert.rejects(changeIdentityLifecycle({rpc:async()=>({data:value,error:null})},command));
  }
  await assert.rejects(changeIdentityLifecycle({rpc:async()=>({data:reply,error:{message:"missing RPC"}})},command));
});
