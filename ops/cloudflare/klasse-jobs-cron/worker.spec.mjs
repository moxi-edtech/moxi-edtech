import assert from "node:assert/strict";
import test from "node:test";
import worker from "./worker.mjs";

test("cron mantém a fila limitada e sinaliza falha sem logar conteúdo externo", async () => {
  const original=globalThis.fetch;
  const originalInfo=console.info;
  const records=[];
  const calls=[];
  console.info=(...args)=>records.push(args);
  try {
    const run=async (responses, shouldFail=false)=>{
      calls.length=0; records.length=0;
      globalThis.fetch=async (url,opts)=>{
        calls.push({url,method:opts.method}); 
        assert.equal(opts.headers["x-job-token"],"test-only");
        const [status,body]=responses.shift();
        return new Response(JSON.stringify(body),{status});
      };
      const work=worker.scheduled({cron:"0 6 * * *"},{OUTBOX_JOB_TOKEN:"test-only"});
      if(shouldFail) await assert.rejects(work,/GRADE_DEADLINE_CRON_FAILED/); else await work;
      assert.equal(responses.length,0);
      assert.ok(calls.slice(1).every(c=>c.url.endsWith("?topic=grade_deadline_digest_email")));
      assert.doesNotMatch(JSON.stringify(records),/test-only|secret-body/);
    };
    await run([[200,{ok:true,accoes:1,escolas:[{}],raw:"secret-body"}],[200,{processed:1,sent:1,failed:0}],[200,{processed:0}]]);
    assert.equal(calls.length,3);
    await run([[200,{ok:true,accoes:0,escolas:[{erro:"snapshot_indisponivel"}]}],[200,{processed:0}]],true);
    await run([[503,{ok:false,error:"secret-body"}],[200,{processed:0}]],true);
    await run([[200,{ok:true,accoes:1,escolas:[]}],[200,{processed:1,failed:1}],[200,{processed:0}]],true);
    await run([[200,{ok:true,accoes:100,escolas:[]}],...Array.from({length:4},()=>[200,{processed:25,sent:25}])]);
    assert.equal(calls.length,5);
  } finally {globalThis.fetch=original;console.info=originalInfo;}
});
