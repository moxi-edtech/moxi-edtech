import test from "node:test";
import assert from "node:assert/strict";
import {FIXTURES,marker,csvFor,safeConfirm,safeContact,checkpoint,boundedRequest} from "./homologacao_financeiro_lifecycle.mjs";
test("finance fixtures are disjoint; candidate test imports exact decimal values and date",()=>{
 const a=FIXTURES.alfa,b=FIXTURES.beta;
 assert.notEqual(a.school,b.school);assert.equal(new Set([...a.students,...b.students]).size,4);
 const tag=marker("1234-1","alfa");assert.match(csvFor(tag,25000),/10\/12\/2026;QA-FIN-1234-1-alfa;QA-FIN-1234-1-alfa;25\.000,00/);
 assert.match(csvFor(tag+"-partial",35000,true),/;abc\n$/);
 for(const bad of ["", "other;data", "QA-FIN-1-1-production"])assert.throws(()=>csvFor(bad,25000),/UPLOAD_SCOPE/);
 assert.throws(()=>csvFor(tag,100),/UPLOAD_SCOPE/);assert.throws(()=>marker("1234-1","prod"),/RUN_ID/);
});
test("confirm accepts fixed synthetic student only and exact UUIDs",()=>{
 const a=FIXTURES.alfa,b=FIXTURES.beta,tx=a.students[0],debt=a.students[1];
 assert.deepEqual(safeConfirm(a,tx,a.students[0],debt),{transacaoId:tx,alunoId:a.students[0],mensalidadeId:debt});
 for(const v of [[a,tx,b.students[0],debt],[{},tx,a.students[0],debt],[a,"bad",a.students[0],debt],[a,tx,a.students[0],"bad"]])assert.throws(()=>safeConfirm(...v),/CONFIRM_SCOPE/);
});
test("contact guard rejects real recipients and foreign students",()=>{
 const a=FIXTURES.alfa,base={id:a.students[0],escola_id:a.school,email:"qa@classe.invalid"};
 assert.doesNotThrow(()=>safeContact(base,a));
 for(const change of [{telefone:"900000000"},{encarregado_telefone:"900000000"},{telefone_responsavel:"900000000"},{responsavel_contato:"123"},{encarregado_email:"other@example.org"},{email:"person@example.org"}])assert.throws(()=>safeContact({...base,...change},a),/EXTERNAL_CONTACT/);
 assert.throws(()=>safeContact({...base,id:FIXTURES.beta.students[0]},a),/CONTACT_SCOPE/);
});

test("diagnostic labels cannot expose secrets or arbitrary values",()=>{
 assert.throws(()=>checkpoint("alfa","untrusted-url-or-secret"),/DIAGNOSTIC_SCOPE/);
 assert.throws(()=>checkpoint("production","browser-login"),/DIAGNOSTIC_SCOPE/);
 assert.doesNotThrow(()=>checkpoint("alfa","file-select-and-response"));
});

test("only idempotent GET timeouts get one retry; writes never replay", async()=>{
 const timeout=()=>Object.assign(new Error("synthetic"),{name:"TimeoutError"});
 let n=0; const op=async()=>{if(++n===1)throw timeout();return 42};const wait=async()=>{};
 assert.equal(await boundedRequest("GET",op,wait),42);assert.equal(n,2);
 n=0;await assert.rejects(boundedRequest("POST",op,wait),/synthetic/);assert.equal(n,1);
 n=0;await assert.rejects(boundedRequest("GET",async()=>{n++;throw timeout()},wait),/synthetic/);assert.equal(n,2);
 n=0;await assert.rejects(boundedRequest("GET",async()=>{n++;throw new Error("denied")},wait),/denied/);assert.equal(n,1);
});
