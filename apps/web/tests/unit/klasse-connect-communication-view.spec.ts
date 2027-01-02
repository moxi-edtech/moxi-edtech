import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeSmsGuardianPhone, smsFinanceContactVersion, manualSmsEnabled, canComposeSms, communicationAccess, filterSmsHistory, smsJobStateLabel, smsStateLabel, smsWindowMetrics } from "../../src/lib/klasse-connect/communication-view";
test("communication cards respect the separate existing role boundaries",()=>{
 assert.deepEqual(communicationAccess("admin","k12"),{smsManagement:true,finance:true,notices:true});
 assert.deepEqual(communicationAccess("secretaria","k12"),{smsManagement:false,finance:false,notices:true});
 assert.deepEqual(communicationAccess("admin_financeiro","k12"),{smsManagement:true,finance:true,notices:true});
 assert.deepEqual(communicationAccess("financeiro","k12"),{smsManagement:false,finance:true,notices:false});
 for(const role of ["professor","aluno","",null])assert.deepEqual(communicationAccess(role,"k12"),{smsManagement:false,finance:false,notices:false});
 assert.deepEqual(communicationAccess("admin","formacao"),{smsManagement:false,finance:false,notices:false});
});
test("history combines queued and leased without claiming delivery",()=>{
 const jobs=[{state:"queued",recipient:"••••1234",is_test:true},{state:"leased",recipient:"••••5678",is_test:false,origin_kind:"automation",automation_event:"payment.confirmed"},{state:"accepted",recipient:"••••1234",is_test:false,origin_kind:"finance_charge"}];
 const labels=new Map([["payment.confirmed","Pagamento confirmado"]]);
 assert.equal(filterSmsHistory(jobs,"queued","",labels).length,2);
 assert.deepEqual(filterSmsHistory(jobs,"all","pagamento",labels),[jobs[1]]);
 assert.deepEqual(filterSmsHistory(jobs,"accepted","1234",labels),[jobs[2]]);
 assert.equal(smsStateLabel("accepted"),"Aceite pelo modem");
 assert.equal(smsJobStateLabel({state:"accepted",via:"computer",delivery:null}),"Aceite pelo modem");
 assert.equal(smsJobStateLabel({state:"accepted",via:"provider",delivery:"pending"}),"Aceite pelo fornecedor");
 assert.equal(smsJobStateLabel({state:"accepted",via:"provider",delivery:"delivered"}),"Entregue");
 assert.equal(smsJobStateLabel({state:"accepted",via:"provider",delivery:"failed"}),"Não entregue");
 assert.equal(smsJobStateLabel({state:"uncertain",via:"provider",delivery:"unknown"}),"Resultado por confirmar");
 assert.equal(smsStateLabel("constructor"),"Estado indisponível");
 assert.deepEqual(smsWindowMetrics({accepted:2,leased:1,sending:3,queued:2,uncertain:1,expired:4,not_sent:5}),{accepted:2,pending:6,uncertain:1,notSent:5,expired:4});
 assert.equal(smsWindowMetrics(null).accepted,0);
});

test("the current finance template fits the single-message estimate shown in confirmation",()=>{
 const sql=readFileSync(new URL("../../../../services/klasse-connect/db/integrations.sql",import.meta.url),"utf8");
 const statement=sql.match(/klasse_sms_enqueue\(p_school,gen_random_uuid\(\),c\.phone,'([^']+)',clock_timestamp\(\)\+interval '10 minutes'\)/);
 assert.ok(statement,"manual finance template contract missing");
 assert.ok(statement[1].length<=70,"update the one-SMS estimate before changing the template");
});

test("manual SMS role remains separate from modem administration and finance",()=>{
 assert.equal(canComposeSms("secretaria","k12"),true);
 assert.equal(canComposeSms("admin_financeiro","k12"),true);
 for(const role of ["professor","aluno","financeiro",null])assert.equal(canComposeSms(role,"k12"),false);
 assert.equal(canComposeSms("admin","formacao"),false);
 assert.equal(communicationAccess("secretaria","k12").smsManagement,false);
});

test("manual SMS gate only accepts explicit true from a structured RPC response",()=>{
 for(const value of [undefined,null,false,true,"true",{}, {enabled:false},{enabled:"true"}])assert.equal(manualSmsEnabled(value),false);
 assert.equal(manualSmsEnabled({enabled:true}),true);
});

test("finance one-click consent binds the actual displayed guardian contact",async()=>{
 assert.equal(normalizeSmsGuardianPhone("923 123 456"),"+244923123456");
 assert.equal(normalizeSmsGuardianPhone("+244 (923) 123-456"),"+244923123456");
 for(const invalid of [null,"","92312345","123456789","+5511999999999","923123456x"])assert.equal(normalizeSmsGuardianPhone(invalid),null);
 const school="10000000-0000-4000-8000-000000000001",matricula="50000000-0000-4000-8000-000000000001";
 const {createHash}=await import("node:crypto");
 assert.equal(await smsFinanceContactVersion(school,matricula,"+244923123456"),createHash("sha256").update(school+":"+matricula+":+244923123456").digest("hex"));
 assert.notEqual(await smsFinanceContactVersion(school,matricula,"+244923123456"),await smsFinanceContactVersion(school,matricula,"+244924123456"));
});

test("SMS one-click views retain no redundant confirmation and keep explicit consent",()=>{
 const root="../../src/";
 const composer=readFileSync(new URL(root+"components/klasse-connect/ManualSmsComposer.tsx",import.meta.url),"utf8");
 assert.doesNotMatch(composer,/ModalShell|Rever envio|Confirmar envio/);
 assert.match(composer,/action:"preview"/);
 assert.match(composer,/action:"enqueue",\.\.\.request/);
 assert.match(composer,/pending\?\?\{kind,scope:selected.id,template,key:crypto.randomUUID\(\)/);
 const finance=readFileSync(new URL(root+"app/escola/[id]/(portal)/financeiro/cobrancas/CarteiraCobrancasClient.tsx",import.meta.url),"utf8");
 assert.match(finance,/<FinanceSmsButton /);
 const handler=readFileSync(new URL(root+"components/klasse-connect/FinanceSmsButton.tsx",import.meta.url),"utf8");
 assert.doesNotMatch(handler,/await confirm\(/);
 assert.match(handler,/preview.contact_version !== expected/);
 assert.match(handler,/consent: true/);
 const central=readFileSync(new URL(root+"app/escola/[id]/(portal)/admin/comunicacao/sms/page.tsx",import.meta.url),"utf8");
 assert.match(central,/Número autorizado para o teste<input/);
 assert.match(central,/action:"test",key,phone,consent:true/);
});

test("installation flow checks the issued gateway, not any online host",()=>{
 const source=readFileSync(new URL("../../src/app/escola/[id]/(portal)/admin/comunicacao/sms/page.tsx",import.meta.url),"utf8");
 assert.match(source,/items.find\(h=>h.id===pairHostId\)/);
 assert.match(source,/setPairHostId\(r.gateway_id\)/);
 assert.match(source,/if\(pairingConfirmed\)setPair\(null\)/);
 assert.match(source,/pairingConfirmed\?"Concluir":"Fechar"/);
});

test("Windows download is exposed only for explicitly approved immutable release metadata",async()=>{
 const {approvedWindowsRelease}=await import("../../src/lib/klasse-connect/windows-release");
 const url="https://downloads.klasse.ao/connect/1.2.3/KLASSE-Connect-Setup.exe",hash="a".repeat(64);
 assert.deepEqual(approvedWindowsRelease(url,hash,"1.2.3"),{url,sha256:hash,version:"1.2.3"});
 for(const invalid of [undefined,"http://downloads.klasse.ao/connect/1.2.3/KLASSE-Connect-Windows.zip",url+"?token=secret",url+"#x",url.replace("downloads.klasse.ao","downloads.klasse.ao.evil.example"),url.replace("downloads.klasse.ao","user@downloads.klasse.ao"),url.replace("1.2.3","latest")])assert.equal(approvedWindowsRelease(invalid,hash,"1.2.3"),null);
 assert.equal(approvedWindowsRelease(url,"bad","1.2.3"),null);
 assert.equal(approvedWindowsRelease(url,hash,"2.0.0"),null);
});

test("school setup uses a single code and no manual modem field",()=>{
 const source=readFileSync(new URL("../../src/app/escola/[id]/(portal)/admin/comunicacao/sms/page.tsx",import.meta.url),"utf8");
 assert.match(source,/action:"issue_setup"/);
 assert.doesNotMatch(source,/setFingerprint|action:"bind_modem"/);
 assert.match(source,/data\?\.windows_release/);
});

test("dedicated Connect routes and tenant navigation are wired", async()=>{
 const {sidebarConfig}=await import("../../src/lib/sidebarNav");
 assert.ok(sidebarConfig.superadmin?.some(x=>x.href==="/super-admin/klasse-connect"));
 assert.ok(sidebarConfig.operacoes?.some(x=>x.href==="/escola/[escolaId]/operacoes/comunicacao/sms"));
 assert.ok(!sidebarConfig.admin?.some(x=>x.href==="/escola/[escolaId]/admin/comunicacao/sms"));
 assert.equal(communicationAccess("admin_financeiro","formacao").smsManagement,false);
 assert.equal(communicationAccess("admin_secretaria","k12").smsManagement,false);
 const root="../../src/";
 const layout=readFileSync(new URL(root+"app/escola/[id]/(portal)/admin/comunicacao/sms/layout.tsx",import.meta.url),"utf8");
 assert.match(layout,/resolveEscolaIdForUser/);
 assert.match(layout,/communicationAccess/);
 const shell=readFileSync(new URL(root+"components/layout/klasse/AppShell.tsx",import.meta.url),"utf8");
 assert.match(shell,/canManageConnect/);
 const superRoute=readFileSync(new URL(root+"app/api/super-admin/diagnostics/route.ts",import.meta.url),"utf8");
 assert.ok(superRoute.indexOf("await requireSuperAdminRoute()")<superRoute.indexOf('params.get("view") === "sms-summary"'));
});

test("Connect association needs neither an equipment name nor a separate registry step",()=>{
 const page=readFileSync(new URL("../../src/app/escola/[id]/(portal)/admin/comunicacao/sms/page.tsx",import.meta.url),"utf8");
 const api=readFileSync(new URL("../../src/app/api/escola/[id]/admin/comunicacao/sms/route.ts",import.meta.url),"utf8");
 assert.doesNotMatch(page,/Nome do computador|Associar computador|Autorizar computador|setStep\(|setName\(/);
 assert.match(page,/act\(\{action:"issue_setup"\}\)/);
 assert.match(page,/Gerar código de associação/);
 assert.match(page,/pairingHost=data\?\.items.find\(h=>h.id===pairHostId\)/);
 assert.match(api,/z.literal\("issue_setup"\), label: z.string\(\).trim\(\).min\(1\).max\(80\).optional\(\)/);
 assert.match(api,/p_label:d.action==="issue_setup"\?/);
 assert.match(api,/crypto.randomUUID\(\)/);
 assert.match(api,/request.headers.get\("origin"\)!==new URL\(request.url\).origin/);
 assert.match(api,/resolveEscolaIdForUser/);
 assert.match(page,/Segurança da ligação/);
 assert.match(page,/action:"revoke",id:target.id/);
 assert.doesNotMatch(page,/setModal\("automations"\)|action:"automation_limit"/);
});
