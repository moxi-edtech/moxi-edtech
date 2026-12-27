import assert from "node:assert/strict";
import test from "node:test";
import {runGradeJobs} from "../../../../scripts/cloudflare/klasse-jobs-cron-whatsapp.mjs";
const event={cron:"0 6 * * *"},env={OUTBOX_JOB_TOKEN:"synthetic-token"};
function fake({badGrade=false,repeat=0,failTopic=""}={}){
 const calls=[],log=[];
 const fetcher=async(url,opts)=>{
   const u=new URL(url);assert.equal(u.origin,"https://app.klasse.ao");assert.equal(opts.method,"POST");assert.equal(opts.headers["x-job-token"],env.OUTBOX_JOB_TOKEN);
   calls.push(u.pathname+u.search);
   if(u.pathname.endsWith("grade-deadlines"))return Response.json({ok:!badGrade},{status:badGrade?503:200});
   const topic=u.searchParams.get("topic");
   if(topic===failTopic)return Response.json({error:"synthetic"},{status:503});
   return Response.json({ok:true,processed:repeat});
 };
 return {calls,log,fetcher,logger:(...args)=>log.push(args)};
}
test("default only existing email topic, no paid drain",async()=>{const x=fake();await runGradeJobs(event,env,x.fetcher,x.logger);assert.deepEqual(x.calls,["/api/jobs/grade-deadlines","/api/jobs/outbox?topic=grade_deadline_digest_email"]);});
test("each purpose opt-in independently and exact scopes",async()=>{const x=fake();await runGradeJobs(event,{...env,WHATSAPP_CRON_DIRECTOR_ENABLED:"true"},x.fetcher,x.logger);assert.deepEqual(x.calls,["/api/jobs/grade-deadlines","/api/jobs/outbox?topic=grade_deadline_digest_email","/api/jobs/outbox?topic=director_whatsapp_notice"]);});
test("grade failure preserves email, blocks paid topics",async()=>{const x=fake({badGrade:true});await runGradeJobs(event,{...env,WHATSAPP_CRON_ACADEMIC_ENABLED:"true",WHATSAPP_CRON_DIRECTOR_ENABLED:"true"},x.fetcher,x.logger);assert.equal(x.calls.length,2);});
test("maximum four batches at 25, no unsafe retry; no other topics",async()=>{const x=fake({repeat:25});const r=await runGradeJobs(event,{...env,WHATSAPP_CRON_ACADEMIC_ENABLED:"true",WHATSAPP_CRON_DIRECTOR_ENABLED:"true"},x.fetcher,x.logger);assert.equal(x.calls.length,13);assert.equal(r.teacher.processed,100);assert.equal(r.director.processed,100);});
test("paid topic denied is not retried, no recipient or token in logs",async()=>{const x=fake({failTopic:"director_whatsapp_notice"});const r=await runGradeJobs(event,{...env,WHATSAPP_CRON_DIRECTOR_ENABLED:"true"},x.fetcher,x.logger);assert.equal(r.director.ok,false);assert.equal(x.calls.length,3);assert.ok(!JSON.stringify(x.log).includes(env.OUTBOX_JOB_TOKEN));});
test("missing cron token performs no request",async()=>{const x=fake();assert.equal((await runGradeJobs(event,{},x.fetcher,x.logger)).ok,false);assert.equal(x.calls.length,0);});
