import test from "node:test";
import assert from "node:assert/strict";
import { communicationAccess, filterSmsHistory, smsStateLabel, smsWindowMetrics } from "../../src/lib/klasse-connect/communication-view";
test("communication cards respect the separate existing role boundaries",()=>{
 assert.deepEqual(communicationAccess("admin","k12"),{smsManagement:true,finance:true,notices:true});
 assert.deepEqual(communicationAccess("secretaria","k12"),{smsManagement:false,finance:false,notices:true});
 assert.deepEqual(communicationAccess("admin_financeiro","k12"),{smsManagement:false,finance:true,notices:true});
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
 assert.equal(smsStateLabel("constructor"),"Estado indisponível");
 assert.deepEqual(smsWindowMetrics({accepted:2,leased:1,sending:3,queued:2,uncertain:1,expired:4,not_sent:5}),{accepted:2,pending:6,uncertain:1,notSent:5,expired:4});
 assert.equal(smsWindowMetrics(null).accepted,0);
});
