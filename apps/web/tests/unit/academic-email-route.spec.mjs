import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";

// Exercise the exact route bodies, real planners, parser and renderer. Only
// the external boundaries (NextResponse, Supabase, mailer) are synthetic.
// No live URLs, service credentials, outbox records or external sends.
const root=new URL("../../src/",import.meta.url);
const stub=(source)=>"data:text/javascript,"+encodeURIComponent(source);
const cache=new Map();
const boundary=new Map([
  ["next/server",stub("export const NextResponse={json:(v,init)=>Response.json(v,init)}")],
  ["@supabase/supabase-js",stub("export const createClient=()=>globalThis.__qa918.admin")],
  ["@/lib/api/gradeLaunchSnapshot",stub("export const luandaToday=()=> '2026-12-26'")],
  ["@/lib/outbox",stub("export const enqueueOutboxEvent=(_a,event)=>globalThis.__qa918.enqueue(event)")],
  ["@/lib/notificacoes/dispatchDirectorNotificacao",stub("export const dispatchDirectorNotificacao=(_a)=>globalThis.__qa918.dispatchDirector()")],
  ["@/lib/mailer",stub("export const sendMail=(message)=>globalThis.__qa918.sendMail(message);export const buildKlasseEmailHtml=()=>'<p>legacy layout</p>';export const buildLifecycleReminderEmail=()=>{throw Error('unexpected billing')}")],
  ["@/lib/server/outbox-error",stub("export const outboxErrorCode=e=>e.message")],
  ["@/lib/server/outbox-transition",stub("export const buildOutboxTransition=i=>({status:i.status,last_error:i.lastError})")],
]);
const unused=new Map([
 ["@/lib/student-integrity/deliver-access-invitation",["deliverStudentAccessInvitation"]],
 ["@/lib/student-integrity/provision-access",["prepareStudentAccess"]],
 ["@/lib/activationLink",["createActivationToken"]],
 ["@/lib/server/whatsappUtility",["isWahaEnabled","nextRetryAt","normalizeWhatsappPhone","sendWahaTextMessage","hashPhone","maskPhone","resolveCommunicationContactByPhone","toWahaMessageId"]],
 ["@/lib/school-profile/resolve-school-profile",["resolveSchoolOperatingProfile"]],
 ["@/lib/school-profile/guards",["requireFinanceChargeMessages"]],
 ["@/lib/billing/subscription-email",["billingEmailCopy"]],
 ["@/lib/financeiro/manual-email",["registeredPaymentEmail"]],
]);
for (const [key,names] of unused) boundary.set(key,stub(names.map(n=>`export const ${n}=()=>{throw Error('unexpected external path: ${n}')}`).join("\n")));

function compile(url) {
  const key=url.href;
  if(cache.has(key)) return cache.get(key);
  const source=readFileSync(url,"utf8");
  const result=ts.transpileModule(source,{fileName:url.pathname,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},
    transformers:{before:[ctx=>file=>ts.visitNode(file,function visit(node) {
      if(ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)){
        if(node.importClause?.isTypeOnly) return undefined;
        const spec=node.moduleSpecifier.text;
        let target=boundary.get(spec);
        if(!target && (spec.startsWith("@/lib/notificacoes/") || spec==="@/lib/server/whatsapp-cloud")) target=compile(new URL(spec.slice(2)+".ts",root));
        if(!target && spec.startsWith(".")) target=compile(new URL(spec+".ts",url));
        assert.ok(target,"unexpected import: "+spec);
        return ctx.factory.updateImportDeclaration(node,node.modifiers,node.importClause,ctx.factory.createStringLiteral(target),node.attributes);
      }
      return ts.visitEachChild(node,visit,ctx);
    })]}});
  const out=stub(result.outputText);cache.set(key,out);return out;
}

const school="qa-school",p1="qa-teacher",uid="qa-user",dg="qa-dg";
const now="2026-12-26T12:00:00.000Z",deadline="2026-12-28T23:00:00.000Z";
const pauta={
  professor_id:p1,professor_nome:"Professor Fictício",turma_nome:"Turma A",
  turma_classe_num:12,turma_curso_nome:"Ciências Humanas",turma_turno:"Manhã",
  turma_letra:"A",disciplina_nome:"História",estado:"notas_pendentes",
  componentes_previstos:64,componentes_preenchidos:63,notas_em_falta:1,
  alunos_sem_notas:1,alunos_total:32,lancar_url:null,
};
const turmaA={turma_id:"qa-turma-a",turma_nome:"Turma A",turma_classe_num:12,turma_curso_nome:"Ciências Humanas",turma_turno:"Manhã",turma_letra:"A",alunos_total:32,alunos_com_avaliacao_completa:31,alunos_afectados:1,alunos_indisponiveis:0,pautas_total:1,pautas_concluidas:0,pautas_pendentes:1,pautas_indisponiveis:0,pautas_sem_alunos:0};
const turmaB={...turmaA,turma_id:"qa-turma-b",turma_nome:"Turma B",turma_letra:"B",alunos_total:32,alunos_com_avaliacao_completa:32,alunos_afectados:0,pautas_concluidas:1,pautas_pendentes:0};
const resumoProfessor={turmas_resumo:{total:1,concluidas:0,indisponiveis:0,sem_alunos:0},alunos_resumo:{total:32,com_avaliacao_completa:31,afectados:1,indisponiveis:0},pautas_resumo:{total:1,concluidas:0,pendentes:1,indisponiveis:0,sem_alunos:0},turmas:[turmaA]};
const snapshot={snapshot:{periodo_id:"qa-term",trimestre:1,ano:2026,prazo_efectivo_em:deadline,
  total:2,concluidas:1,por_concluir:0,notas_pendentes:1,sem_alunos:0,indisponivel:0,
  professores_terminaram:0,professores_faltam:1,sem_professor:0},
  escola_nome:"Escola Fictícia",ano_letivo_id:"qa-year",data_snapshot:now,pautas:[pauta,{...pauta,professor_id:null,professor_nome:null,turma_nome:"Turma B",turma_letra:"B",estado:"concluida",componentes_preenchidos:64,notas_em_falta:0,alunos_sem_notas:0}],pendencias:[pauta],
  turmas_resumo:{total:2,concluidas:1,indisponiveis:0,sem_alunos:0},
  alunos_resumo:{total:64,com_avaliacao_completa:63,afectados:1,indisponiveis:0},pautas_resumo:{total:2,concluidas:1,pendentes:1,indisponiveis:0,sem_alunos:0},turmas:[turmaA,turmaB],
  resumo_por_professor:{[p1]:resumoProfessor},
  directores:[{user_id:dg,email:"qa-director@example.invalid"}],
  professores:[{professor_id:p1,user_id:uid,email:"qa-teacher@example.invalid"}],
  prorrogado:false,alunos_unicos_sem_notas:1,alunos_unicos_sem_notas_por_professor:{[p1]:1}
};
function fixture(opts={}) {
  const emails=[],updates=[],claims=[],enqueued=[],recipientCalls=[],topicClaims=[],whatsappContextCalls=[];
  let preferencesRead=0,notifications=0;
  const prefs=[{user_id:dg,enabled:true,cadence:"alerta_prazo"},{user_id:uid,enabled:true,cadence:"alerta_prazo"}];
  const db=(table,op,fields,filters)=>{
    if(table==="grade_deadline_digest_gates") return fields==="escola_id"?{data:[{escola_id:school}]}:{data:{enabled:true}};
    if(table==="notificacao_email_preferencias") {
      preferencesRead++;
      return {data:preferencesRead>1&&opts.optOutTeacher?[prefs[0]]:prefs};
    }
    if(table==="grade_deadline_dispatch_log"){
      if(op==="upsert"){claims.push(fields);return {data:[]};}
      if(opts.claimReadError) return {error:{message:"injected claims failure"}};
      return {data:(opts.claimed??[]).filter(k=>filters.keys.includes(k)).map(idempotency_key=>({idempotency_key}))};
    }
    if(table==="outbox_events"&&op==="update"){updates.push({fields,filters});return {data:[]};}
    if(table==="outbox_events"&&op==="select"){
      if(opts.outboxReadError) return {error:{message:"injected outbox read failure"}};
      return {data:(opts.queued??[]).filter(r=>filters.keys.includes(r.idempotency_key))};
    }
    throw Error("unexpected table "+table+" "+op);
  };
  const admin={
    from(table){
      let op,fields,filters={};const query={
        select(f){op="select";fields=f;return this;},eq(key,value){filters[key]=value;return this;},
        in(key,values){assert.equal(key,"idempotency_key");filters.keys=values;return this;},
        maybeSingle(){return Promise.resolve(db(table,op,fields,filters));},
        upsert(f){op="upsert";fields=f;return this;},update(f){op="update";fields=f;return this;},
        then(resolve,reject){return Promise.resolve().then(()=>db(table,op,fields,filters)).then(resolve,reject);}
      };return query;
    },
    async rpc(name,args){
      if(name==="grade_deadline_job_snapshot_v1") return {data:snapshot};
      if(name==="claim_outbox_events"){assert.equal(args.p_topic,opts.topic??"grade_deadline_digest_email");topicClaims.push(args.p_topic);return {data:opts.events??[]};}
      if(name==="saas_billing_whatsapp_context"){whatsappContextCalls.push(args);return opts.whatsappContextError?{data:null,error:{message:opts.whatsappContextError}}:{data:opts.whatsappContext,error:null};}
      if(name==="grade_deadline_email_recipient_allowed_v1"){
        recipientCalls.push(args);
        return opts.rpcError?{data:null,error:{message:"test timeout"}}:{data:opts.recipientAllowed!==false,error:null};
      }
      throw Error("unexpected rpc "+name);
    },
  };
  return {admin,emails,updates,claims,enqueued,recipientCalls,topicClaims,whatsappContextCalls,
    get notifications(){return notifications;},
    async enqueue(event){enqueued.push(event);return opts.enqueueNull?null:"event-id";},
    async dispatchDirector(){notifications++;return {ok:true,notified:1};},
    async sendMail(mail){emails.push(mail);return {ok:true};},
  };
}
function request(path,token="synthetic-test-token") {
  return new Request("https://qa.invalid"+path,{method:"POST",headers:{"x-job-token":token}});
}

test("actual #918 routes: gate/dedupe, consent revalidation, invalid scope and no real send", async () => {
  const oldEnv=Object.fromEntries(["CRON_SECRET","OUTBOX_JOB_TOKEN","NEXT_PUBLIC_SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY"].map(k=>[k,process.env[k]]));
  Object.assign(process.env,{CRON_SECRET:"synthetic-test-token",OUTBOX_JOB_TOKEN:"synthetic-test-token",
    NEXT_PUBLIC_SUPABASE_URL:"https://qa.invalid",SUPABASE_SERVICE_ROLE_KEY:"synthetic-not-a-credential"});
  try{
    const {POST:job}=await import(compile(new URL("app/api/jobs/grade-deadlines/route.ts",root)));
    const {POST:worker}=await import(compile(new URL("app/api/jobs/outbox/route.ts",root)));
    let f=globalThis.__qa918=fixture({claimReadError:true});
    assert.equal((await job(request("/api/jobs/grade-deadlines","wrong"))).status,401);
    const failedRead=await (await job(request("/api/jobs/grade-deadlines"))).json();
    assert.equal(failedRead.accoes,0);assert.equal(f.enqueued.length,0);assert.equal(f.notifications,0);

    f=globalThis.__qa918=fixture({optOutTeacher:true});
    const out=await (await job(request("/api/jobs/grade-deadlines"))).json();
    assert.equal(out.accoes,2); assert.equal(f.enqueued.length,1);
    assert.equal(f.enqueued[0].payload.recipientUserId,dg);
    assert.match(f.enqueued[0].payload.subject,/1 turma por concluir/);
    assert.equal(f.enqueued[0].payload.report.alunosUnicosSemNotas,1);
    assert.equal(f.enqueued[0].payload.report.resumoAcademico.turmas_resumo.total,2);
    assert.equal(f.enqueued[0].payload.report.resumoAcademico.alunos_resumo.total,64);
    assert.match(f.enqueued[0].payload.report.dashboardUrl,/direccao\?area=notas/);
    const original=f.enqueued[0];
    f=globalThis.__qa918=fixture({outboxReadError:true});
    assert.equal((await (await job(request("/api/jobs/grade-deadlines"))).json()).accoes,0);
    assert.equal(f.enqueued.length,0);
    f=globalThis.__qa918=fixture();
    await job(request("/api/jobs/grade-deadlines"));
    const teacherEvent=f.enqueued.find(e=>e.payload.recipientUserId===uid);
    assert.ok(teacherEvent);
    assert.match(teacherEvent.payload.subject,/1 turma por concluir/);
    assert.equal(teacherEvent.payload.report.resumoAcademico,null);
    assert.equal(teacherEvent.payload.professor.resumoAcademico.turmas_resumo.total,1);
    assert.equal(teacherEvent.payload.professor.resumoAcademico.alunos_resumo.total,32);
    assert.equal(teacherEvent.payload.professor.resumoAcademico.turmas[0].turma_id,"qa-turma-a");
    assert.doesNotMatch(JSON.stringify(teacherEvent.payload),/qa-turma-b/);
    const prevKey=`professor-digest:${school}:${p1}:qa-term:3d`;
    // Antigo prazo: a fila contém prova do prazo anterior, e o novo
    // relatório não é bloqueado. Um evento já enfileirado no novo
    // prazo (mesmo sem claim) impede enviar novamente.
    for(const [effective_deadline,expectTeacher] of [["2026-12-25T23:00:00.000Z",true],[deadline,false]]){
      f=globalThis.__qa918=fixture({queued:[{idempotency_key:prevKey,created_at:now,effective_deadline}]});
      await job(request("/api/jobs/grade-deadlines"));
      assert.equal(f.enqueued.some(e=>e.payload.recipientUserId===uid),expectTeacher);
    }
    f=globalThis.__qa918=fixture({queued:[{idempotency_key:teacherEvent.idempotencyKey,created_at:now}]});
    await job(request("/api/jobs/grade-deadlines"));
    assert.ok(f.enqueued.every(e=>e.payload.recipientUserId!==uid));
    const mailedEvent={id:"qa-event",escola_id:school,event_type:"grade_deadline_digest_email",idempotency_key:original.idempotencyKey,payload:original.payload,attempts:1};
    f=globalThis.__qa918=fixture({claimed:[`director-digest:${school}:${dg}:1:alerta_prazo:3d`]});
    await job(request("/api/jobs/grade-deadlines"));
    assert.ok(f.enqueued.every(e=>e.payload.recipientUserId!==dg));
    f=globalThis.__qa918=fixture({enqueueNull:true});
    await job(request("/api/jobs/grade-deadlines"));
    assert.equal(f.claims.filter(c=>c.kind==="email").length,0);

    const run=async(options)=>{
      const f=globalThis.__qa918=fixture(options);
      const result=await (await worker(request("/api/jobs/outbox?topic=grade_deadline_digest_email"))).json();
      return {f,result};
    };
    let r=await run({events:[mailedEvent]});
    assert.equal(r.result.sent,1);assert.equal(r.f.emails.length,1);
    assert.equal(r.f.emails[0].to,"qa-director@example.invalid");
    assert.match(r.f.emails[0].html,/Escola Fictícia/);
    assert.match(r.f.emails[0].text,/63 de 64 alunos com avaliação completa/i);
    assert.doesNotMatch(r.f.emails[0].text,/Turmas concluídas:|O progresso em números/);
    assert.doesNotMatch(r.f.emails[0].text,/notas previstas|notas em falta/);
    assert.equal(r.f.recipientCalls[0].p_user_id,dg);
    r=await run({events:[mailedEvent],recipientAllowed:false});
    assert.equal(r.result.sent,0);assert.equal(r.result.suppressed,1);assert.equal(r.f.emails.length,0);
    assert.equal(r.f.updates[0].fields.status,"dead");
    r=await run({events:[mailedEvent],rpcError:true});
    assert.equal(r.result.failed,1);assert.equal(r.f.emails.length,0);
    r=await run({events:[{...mailedEvent,escola_id:"other"}]});
    assert.equal(r.result.failed,1);assert.equal(r.f.emails.length,0);assert.equal(r.f.recipientCalls.length,0);
    r=await run({events:[{...mailedEvent,payload:{to:"qa@example.invalid",subject:"legacy",text:"legacy message"}}]});
    assert.equal(r.result.sent,1);assert.equal(r.f.emails[0].html,"<p>legacy layout</p>");assert.equal(r.f.recipientCalls.length,0);
  } finally {
    delete globalThis.__qa918;
    for(const [k,v] of Object.entries(oldEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  }
});


test("actual WhatsApp scoped outbox: disabled no claim, skip not sent, acceptance and review terminal; no real requests", async () => {
  const keys=["CRON_SECRET","OUTBOX_JOB_TOKEN","NEXT_PUBLIC_SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","WHATSAPP_CLOUD_ENABLED","WHATSAPP_CLOUD_TOKEN","WHATSAPP_CLOUD_PHONE_NUMBER_ID","WHATSAPP_CLOUD_API_VERSION"];
  const previous=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  const originalFetch=globalThis.fetch;let calls=0;let accept=true;
  Object.assign(process.env,{CRON_SECRET:"synthetic-test-token",OUTBOX_JOB_TOKEN:"synthetic-test-token",NEXT_PUBLIC_SUPABASE_URL:"https://qa.invalid",SUPABASE_SERVICE_ROLE_KEY:"synthetic-not-a-credential",WHATSAPP_CLOUD_ENABLED:"false",WHATSAPP_CLOUD_TOKEN:"synthetic-token",WHATSAPP_CLOUD_PHONE_NUMBER_ID:"12345",WHATSAPP_CLOUD_API_VERSION:"v25.0"});
  globalThis.fetch=async (url,init)=>{calls++;assert.match(String(url),/^https:\/\/graph\.facebook\.com\/v25\.0\/12345\/messages$/);assert.equal(init.headers.Authorization,"Bearer synthetic-token");return new Response(JSON.stringify(accept?{messages:[{id:"synthetic-wamid"}]}:{}),{status:200});};
  const event={id:"qa-wa",escola_id:school,event_type:"saas_billing_whatsapp",idempotency_key:"wa-key",payload:{kind:"charge"},attempts:1};
  const context={school_id:school,idempotency_key:"wa-key",to:"933000000",recipient_name:"QA",school_name:"Alfa",kind:"charge",data:{milestone:7,due_on:"2027-01-05"}};
  try {
    const {POST:worker}=await import(compile(new URL("app/api/jobs/outbox/route.ts",root)));
    const run=async(options)=>{const f=globalThis.__qa918=fixture({topic:"saas_billing_whatsapp",events:[event],...options});const response=await worker(request("/api/jobs/outbox?topic=saas_billing_whatsapp"));return {f,status:response.status,result:await response.json()};};
    let r=await run({whatsappContext:context});assert.equal(r.status,503);assert.equal(r.f.topicClaims.length,0);assert.equal(calls,0);
    process.env.WHATSAPP_CLOUD_ENABLED="true";
    r=await run({whatsappContext:{skip:true}});assert.equal(r.result.sent,0);assert.equal(r.result.suppressed,1);assert.equal(r.f.updates[0].fields.status,"dead");assert.equal(calls,0);
    r=await run({whatsappContext:{...context,school_id:"other"}});assert.equal(r.result.failed,1);assert.equal(r.f.updates[0].fields.last_error,"SAAS_BILLING_WHATSAPP_DELIVERY_REVIEW_REQUIRED");assert.equal(calls,0);
    r=await run({whatsappContext:context});assert.equal(r.result.sent,1);assert.equal(calls,1);assert.equal(r.f.emails.length,0);assert.deepEqual(r.f.topicClaims,["saas_billing_whatsapp"]);
    accept=false;
    r=await run({whatsappContext:context});assert.equal(r.result.sent,0);assert.equal(r.result.failed,1);assert.equal(r.f.updates[0].fields.status,"dead");assert.equal(calls,2);
    r=await run({whatsappContextError:"SAAS_BILLING_WHATSAPP_DELIVERY_REVIEW_REQUIRED"});assert.equal(r.result.failed,1);assert.equal(r.f.updates[0].fields.status,"dead");assert.equal(calls,2);
  } finally {globalThis.fetch=originalFetch;delete globalThis.__qa918;for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});

