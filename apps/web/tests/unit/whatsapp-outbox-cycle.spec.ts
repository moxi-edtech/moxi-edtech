import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");

test("o ciclo existente acorda o envio de WhatsApp, sem horário novo",()=>{
  const worker=read("inngest/functions/whatsapp-outbox.ts");
  assert.doesNotMatch(worker,/cron:/);
  assert.match(worker,/retries: 0/);
  assert.match(read("inngest/functions/push-notifications.ts"),/if \(!isTargetedEvent\) await wakeWhatsappOutbox\(\);/);
  assert.match(read("app/api/inngest/route.ts"),/whatsappOutboxWorker,/);
});

test("um só executor despacha a fila de comunicação",()=>{
  const lib=read("lib/server/communication-outbox.ts"),route=read("app/api/jobs/outbox/route.ts");
  assert.match(lib,/claim_communication_outbox/);
  assert.doesNotMatch(route,/claim_communication_outbox/);
  assert.match(route,/await processCommunicationOutbox\(admin\)/);
});

test("a consulta prévia só lê e fila vazia ou erro não geram execução",async()=>{
  const {hasWhatsappOutboxWork}=await import("../../src/lib/server/whatsapp-outbox-probe");
  const calls:string[]=[];
  const db=(answer:object)=>({from(){const q:any={};for(const m of ["select","eq","in","or"])q[m]=(...a:unknown[])=>{calls.push(m+":"+JSON.stringify(a));return q;};q.limit=async()=>answer;return q;}});
  assert.equal(await hasWhatsappOutboxWork(db({data:[{id:"1"}],error:null})),true);
  assert.equal(await hasWhatsappOutboxWork(db({data:[],error:null})),false);
  assert.equal(await hasWhatsappOutboxWork(db({data:null,error:{code:"X"}})),false);
  assert.ok(calls.some(c=>c.includes('"approved","queued"')));
  assert.equal(calls.some(c=>/sending|review_required/.test(c)),false);
});
