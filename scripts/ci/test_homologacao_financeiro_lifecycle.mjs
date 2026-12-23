import test from "node:test";
import assert from "node:assert/strict";
import {FIXTURES,marker,csvFor,safeConfirm,safeContact,checkpoint,boundedRequest,reversalPath,checkRecoveryScope,residualClosePayload,RESIDUAL_CLOSE_DATE,safeReceiptPath,receiptQrPath,RECEIPT_QA_DEBTS,normalizeReceiptText,compactPdfText,inspectReceiptPdf,receiptPdfComplete,RECEIPT_CANDIDATE} from "./homologacao_financeiro_lifecycle.mjs";
test("finance fixtures are disjoint; candidate test imports exact decimal values and date",()=>{
 const a=FIXTURES.alfa,b=FIXTURES.beta;
 assert.notEqual(a.school,b.school);assert.equal(new Set([...a.students,...b.students]).size,4);
 const tag=marker("1234-1","alfa");assert.match(csvFor(tag,25000),/10\/12\/2026;QA-FIN-1234-1-alfa;QA-FIN-1234-1-alfa;25\.000,00/);
 assert.match(csvFor(tag+"-partial",35000,true),/;abc;\n$/);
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

test("canonical reversal requires payment UUID, not a debt route, and recovery is exact Alfa only",()=>{
 const a=FIXTURES.alfa,row={id:"5faf5763-b095-4c0e-a349-e5272e0ff913",escola_id:a.school,aluno_id:a.students[0],evidence_url:"extrato-bancario:3911f07c-647c-4c86-b78a-deee8395ed1c",valor_pago:25000,fiscal_documento_id:null,status:"settled"};
 assert.equal(reversalPath(row.id),"/api/financeiro/pagamentos/"+row.id+"/reverter");assert.throws(()=>reversalPath("other"),/REVERSE_PAYMENT_ID/);
 assert.doesNotThrow(()=>checkRecoveryScope(row,a));assert.doesNotThrow(()=>checkRecoveryScope({...row,status:"voided"},a));
 for(const change of [{id:a.students[1]},{aluno_id:a.students[1]},{escola_id:FIXTURES.beta.school},{valor_pago:25001},{fiscal_documento_id:a.students[0]},{status:"pending"},{evidence_url:"other"}])assert.throws(()=>checkRecoveryScope({...row,...change},a),/RECOVERY_SCOPE/);
 assert.throws(()=>checkRecoveryScope(row,FIXTURES.beta),/RECOVERY_SCOPE/);
});

test("residual QA closes only historical synthetic bank date and print route uses a UUID",()=>{
 const a=FIXTURES.alfa;assert.deepEqual(residualClosePayload(a),{escolaId:a.school,day_key:"2026-12-10",declared:{cash:0,tpa:0,transfer:0,mcx:0}});
 assert.equal(RESIDUAL_CLOSE_DATE,"2026-12-10");assert.throws(()=>residualClosePayload({...a}),/CLOSE_SCOPE/);
 assert.equal(safeReceiptPath(a.students[0]),"/aluno/documentos/"+a.students[0]+"/recibo/print");assert.throws(()=>safeReceiptPath("../other"),/RECEIPT_ID/);
 assert.match(csvFor(marker("123-1","alfa")+"-receipt",25000),/alfa-receipt/);
});

test("receipt retest is bounded to known synthetic debts and QR path",()=>{
 assert.equal(RECEIPT_CANDIDATE,"5de09814a8ae25e28864a2be3bd212b213438c8a");
 assert.equal(new Set(Object.values(RECEIPT_QA_DEBTS).flatMap(x=>[x.prior,x.target])).size,4);
 const id=FIXTURES.alfa.students[0],hash="a".repeat(64);
 assert.equal(receiptQrPath(id,hash),"/api/public/documentos/"+id+"?hash="+hash);
 for(const [p,h] of [["../foreign",hash],[id,"abc"],[id,"a".repeat(63)+"&"]])assert.throws(()=>receiptQrPath(p,h),/RECEIPT_QR_IDENTITY/);
 assert.equal(normalizeReceiptText("KLASSE HOMOLOGAÇÃO\nAlfa"),normalizeReceiptText("KLASSE Homologação Alfa"));
 assert.match(csvFor(marker("123-1","beta")+"-receipt-prior",35000),/beta-receipt-prior/);
 assert.match(csvFor(marker("123-1","alfa")+"-receipt-repay",25000),/alfa-receipt-repay/);
});

test("PDF proof handles tracked uppercase text but demands both complete identities and one page",()=>{
 const text="VIA DA SECRETARIA\nK L A S S E  H O M O L O G A Ç Ã O  A L F A\nRECIBO DE PAGAMENTO\nAluno QA Al fa\nVIA DO ALUNO/ENCARREGADO\nKLASSE HOMOLOGAÇÃO ALFA\nRECIBO DE PAGAMENTO\nAluno QA Alfa";
 const p=inspectReceiptPdf({bytes:new Uint8Array(Buffer.from("%PDF-test")),text,layout:"",pages:1,student:"Aluno QA Alfa",school:"KLASSE Homologação Alfa"});
 assert.equal(p.signature,true); assert.equal(p.schoolCount,2);assert.equal(p.studentCount,2);assert.equal(receiptPdfComplete(p),true);
 assert.equal(receiptPdfComplete({...p,pages:2}),false);assert.equal(receiptPdfComplete({...p,schoolCount:1}),false);
 assert.equal(receiptPdfComplete({...p,pupil:false}),false);assert.notEqual(compactPdfText("Aluno QA Beta"),compactPdfText("Aluno QA Alfa"));
});
