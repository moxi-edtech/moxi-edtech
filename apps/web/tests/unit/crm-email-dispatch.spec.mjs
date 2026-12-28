import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
import {createHash} from "node:crypto";

// Exercise the real worker, recipient parser, payload and retry transitions.
// Only the privileged database and email-provider boundaries are replaced.
const root = new URL("../../src/", import.meta.url);
const moduleUrl = source => "data:text/javascript," + encodeURIComponent(source);
const cache = new Map();
const external = {
  "server-only": moduleUrl("export {};"),
  "@/lib/supabaseServerRole": moduleUrl("export const supabaseServerRole=()=>globalThis.__qaCrmEmail.client();"),
  "@/lib/mailer": moduleUrl("export const buildLifecycleReminderEmail=async v=>({subject:v.subject,text:v.message,html:v.message});export const sendMail=async v=>globalThis.__qaCrmEmail.send(v);"),
  "zod": import.meta.resolve("zod"),
  "node:crypto": "node:crypto",
};
function compile(url) {
  if (cache.has(url.href)) return cache.get(url.href);
  const source = readFileSync(url, "utf8");
  const result = ts.transpileModule(source, {
    fileName: url.pathname,
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext},
    transformers: {before: [ctx => file => ts.visitNode(file, function visit(node) {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        if(node.importClause?.isTypeOnly) return undefined;
        const spec = node.moduleSpecifier.text;
        const target = external[spec] ??
          (spec.startsWith("@/") ? compile(new URL(spec.slice(2)+".ts", root)) :
           spec.startsWith(".") ? compile(new URL(spec+".ts", url)) : null);
        assert.ok(target, "unexpected boundary: "+spec);
        return ctx.factory.updateImportDeclaration(node, node.modifiers, node.importClause, ctx.factory.createStringLiteral(target), node.attributes);
      }
      return ts.visitEachChild(node, visit, ctx);
    })]},
  });
  const out = moduleUrl(result.outputText); cache.set(url.href, out); return out;
}
const uid = n => "10000000-0000-4000-8000-"+String(n).padStart(12,"0");
const now = Date.now();
const date = offset => new Date(now + offset).toISOString();
const env = {
  CRM_EMAIL_RUNTIME:"cloudflare-production",
  CRM_EMAIL_NOTIFICATIONS_ENABLED:"true",
  CRM_COMMERCIAL_EMAIL_ENABLED:"true",
  CRM_EMAIL_ACTIVATED_AT:date(-3600000),
  CRM_NOTIFICATIONS_EMAIL:"crm@klasse.ao",
  CRM_EMAIL_PRODUCTION_DB_URL:"https://abcdefghijklmnopqrst.supabase.co",
  NEXT_PUBLIC_APP_URL:"https://app.klasse.ao",
  SUPABASE_URL:"https://abcdefghijklmnopqrst.supabase.co",
  NEXT_PUBLIC_SUPABASE_URL:"https://abcdefghijklmnopqrst.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY:"synthetic-test-role",
  RESEND_API_KEY:"synthetic-test-key",
};
function fixture(changes={}) {
  const job = {id:uid(1),onboarding_id:uid(2),recipient_side:"school",kinds:["message"],locked_by:uid(3),recipient_hash:null,attempts:1,max_attempts:5,created_at:date(-10000),status:"processing",...changes.job};
  const request = {id:uid(2),crm_lead_id:uid(4),status:"pendente",escola_email:"school@example.invalid",...changes.request};
  const lead = {id:uid(4),onboarding_request_id:uid(2),archived_at:null,email:"school@example.invalid",etapa:"prospeccao",...changes.lead};
  const marketing = {id:uid(5),submission_id:uid(6),crm_lead_id:uid(4),email:"school@example.invalid",origem:"demonstracao",converted_at:date(-10000),metadata_json:{crm_link_source:"landing_commercial"},...changes.marketing};
  const counts = {clients:0,claims:0};
  const attempts=[],writes=[];
  return {
    job,counts,attempts,writes,
    send: async mail=>{attempts.push(mail);return {ok:!changes.failProvider};},
    client() {
      counts.clients++;
      return {
        rpc: async (name,args)=>{assert.equal(name,"crm_claim_email_notifications");assert.deepEqual(args,{p_limit:10});counts.claims++;return {data:[{...job}]};},
        from(table) {
          const filters={}; let patch=null;
          const q={
            select:()=>q,update:value=>{patch=value;return q;},
            eq:(key,value)=>{filters[key]=value;return q;},
            maybeSingle:async()=>{
              if(table==="crm_email_notifications"){
                assert.equal(filters.id,job.id);assert.equal(filters.status,"processing");assert.equal(filters.locked_by,uid(3));
                if(changes.staleLock) return {data:null};
                writes.push(patch);Object.assign(job,patch);return {data:{id:job.id}};
              }
              if(table==="onboarding_requests") return {data:request};
              if(table==="crm_leads") return {data:lead};
              if(table==="marketing_leads") return {data:marketing};
              throw Error("unexpected table "+table);
            }
          };return q;
        }
      };
    }
  };
}
test("real CRM dispatcher remains disabled without approval; only valid fresh claims send, with stable idempotency and lease",async()=>{
  const old=Object.fromEntries([...Object.keys(env),"VERCEL_ENV"].map(k=>[k,process.env[k]]));
  try {
    Object.assign(process.env,env);delete process.env.VERCEL_ENV;
    const {dispatchCrmEmailNotifications:run}=await import(compile(new URL("lib/server/crm-email-worker.ts",root)));
    let f=globalThis.__qaCrmEmail=fixture();
    delete process.env.CRM_EMAIL_RUNTIME;
    assert.deepEqual(await run(),{disabled:true});assert.equal(f.counts.clients,0);
    process.env.CRM_EMAIL_RUNTIME=env.CRM_EMAIL_RUNTIME;
    process.env.SUPABASE_URL="https://hjmcxqchhqrjxdwrootk.supabase.co";
    await assert.rejects(run,/CRM_EMAIL_CONFIGURATION_REQUIRED/);assert.equal(f.counts.clients,0);
    process.env.SUPABASE_URL=env.SUPABASE_URL;
    delete process.env.CRM_EMAIL_PRODUCTION_DB_URL;
    await assert.rejects(run,/CRM_EMAIL_CONFIGURATION_REQUIRED/);assert.equal(f.counts.clients,0);
    process.env.CRM_EMAIL_PRODUCTION_DB_URL=env.CRM_EMAIL_PRODUCTION_DB_URL;
    process.env.NEXT_PUBLIC_APP_URL="https://klasse-app-homologacao.example.invalid";
    await assert.rejects(run,/CRM_EMAIL_CONFIGURATION_REQUIRED/);assert.equal(f.counts.clients,0);
    process.env.NEXT_PUBLIC_APP_URL=env.NEXT_PUBLIC_APP_URL;
    assert.equal((await run()).sent,1);
    assert.equal(f.attempts.length,1);assert.equal(f.attempts[0].to,"school@example.invalid");
    assert.equal(f.attempts[0].idempotencyKey,"crm-notification:"+uid(1));
    assert.equal(f.job.status,"sent");assert.equal(f.job.locked_by,null);
    assert.ok(!f.attempts[0].text.includes(uid(2)));
    for (const [changes, reason] of [
      [{job:{created_at:date(-3600001)}},"CRM_EMAIL_BEFORE_ACTIVATION"],
      [{job:{recipient_hash:"0".repeat(64)}},"CRM_EMAIL_RECIPIENT_CHANGED"],
      [{request:{status:"cancelado"}},"CRM_EMAIL_REQUEST_UNAVAILABLE"],
      [{lead:{archived_at:date(-1000)}},"CRM_EMAIL_LEAD_UNAVAILABLE"],
    ]) {
      f=globalThis.__qaCrmEmail=fixture(changes);
      assert.equal((await run()).skipped,1);assert.equal(f.attempts.length,0);assert.equal(f.job.last_error,reason);
    }
    f=globalThis.__qaCrmEmail=fixture({staleLock:true});
    assert.equal((await run()).stale,1);assert.equal(f.attempts.length,0);
    f=globalThis.__qaCrmEmail=fixture({failProvider:true});
    assert.equal((await run()).failed,1);assert.equal(f.job.status,"failed");assert.equal(f.job.locked_by,null);
    const firstKey=f.attempts[0].idempotencyKey;
    const retry=globalThis.__qaCrmEmail=fixture({job:{recipient_hash:f.job.recipient_hash,attempts:2}});
    assert.equal((await run()).sent,1);assert.equal(retry.attempts[0].idempotencyKey,firstKey);
    const commercialJob={onboarding_id:null,marketing_lead_id:uid(5),kinds:["lead_received"],recipient_hash:createHash("sha256").update("school@example.invalid").digest("hex")};
    f=globalThis.__qaCrmEmail=fixture({job:commercialJob});
    assert.equal((await run()).sent,1);assert.equal(f.attempts[0].to,"school@example.invalid");
    assert.match(f.attempts[0].subject,/Recebemos o seu pedido/);
    f=globalThis.__qaCrmEmail=fixture({job:{...commercialJob,recipient_side:"klasse",recipient_hash:null}});
    assert.equal((await run()).sent,1);assert.equal(f.attempts[0].to,"crm@klasse.ao");
    assert.match(f.attempts[0].subject,/Novo pedido comercial/);
    for(const changes of [
      {job:{...commercialJob,recipient_hash:null}},
      {job:commercialJob,lead:{email:"changed@example.invalid"}},
      {job:commercialJob,lead:{etapa:"perdido"}},
      {job:commercialJob,marketing:{metadata_json:{}}},
    ]) {
      f=globalThis.__qaCrmEmail=fixture(changes);
      assert.equal((await run()).skipped,1);assert.equal(f.attempts.length,0);
    }
    process.env.CRM_COMMERCIAL_EMAIL_ENABLED="false";
    f=globalThis.__qaCrmEmail=fixture({job:commercialJob});
    assert.equal((await run()).skipped,1);assert.equal(f.attempts.length,0);
    assert.equal(f.job.last_error,"CRM_COMMERCIAL_EMAIL_DISABLED");
  }finally{
    for(const [key,value] of Object.entries(old)) if(value===undefined)delete process.env[key]; else process.env[key]=value;
    delete globalThis.__qaCrmEmail;
  }
});
