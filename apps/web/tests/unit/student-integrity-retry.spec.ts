import test from "node:test";
import assert from "node:assert/strict";
import { retryRolledBackTransaction } from "../../src/lib/student-integrity/retry-transaction";

const ok = {data:{ok:true},error:null};
const error = (code:string,message:string) => ({data:null,error:{code,message}});
test("database deadlock is recovered transparently",async()=>{
  let calls=0, waits=0;
  const result=await retryRolledBackTransaction(async()=>++calls===1?error("40P01","deadlock detected"):ok,async()=>{waits++});
  assert.deepEqual(result,ok);
  assert.equal(calls,2);assert.equal(waits,1);
});
test("serialization failures have a strict retry budget",async()=>{
  let calls=0, waits=0;
  const failure=error("40001","could not serialize access due to concurrent update");
  const result=await retryRolledBackTransaction(async()=>{calls++;return failure;},async()=>{waits++});
  assert.equal(result,failure);assert.equal(calls,3);assert.equal(waits,2);
});
test("stale human edits and identity conflicts are not replayed",async()=>{
  for(const failure of [error("40001","O nome foi atualizado por outra pessoa. Recarregue a ficha."),error("P0001","IDENTITY_REVIEW_REQUIRED"),error("42501","NOT_ALLOWED"),error("PGRST000","Connection failed")]){
    let calls=0;
    const result=await retryRolledBackTransaction(async()=>{calls++;return failure;},async()=>{assert.fail("must not retry");});
    assert.equal(result,failure);assert.equal(calls,1);
  }
});
test("unknown network outcome must not be replayed",async()=>{
  let calls=0;
  await assert.rejects(retryRolledBackTransaction(async()=>{calls++;throw new Error("network failure");},async()=>{assert.fail("must not retry");}),/network failure/);
  assert.equal(calls,1);
});
