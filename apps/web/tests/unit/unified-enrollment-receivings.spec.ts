import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { candidateProofPath,candidateReceivingRow,candidateConversionPayload,receivingPageWindow,interleaveReceivingPage,receivingAmount } from "../../src/lib/financeiro/receiving-candidature";
import { sidebarConfig } from "../../src/lib/sidebarNav";
const school="school-a", candidate="candidate-a";
const valid={id:candidate,updated_at:"2026-12-09T12:00:00.000Z",status:"aguardando_compensacao",turma_preferencial_id:"turma-a",pagamento:{metodo:"TRANSFERENCIA",valor_esperado:1000,valor_declarado:"1.000,00",comprovativo_path:school+"/"+candidate+"/proof.pdf",referencia:"REF"}};
test("public portal proof is scoped and legacy URLs cannot escape the bucket",()=>{
  const path=school+"/"+candidate+"/proof.pdf";
  assert.equal(candidateProofPath(valid.pagamento,school,candidate),path);
  assert.equal(candidateProofPath({comprovativo_url:"https://x.supabase.co/storage/v1/object/sign/candidaturas/"+path+"?token=x"},school,candidate,"https://x.supabase.co"),path);
  for(const comprovativo_path of ["other/"+candidate+"/proof.pdf",school+"/other/proof.pdf",school+"/"+candidate+"/../proof.pdf","https://evil.invalid/proof.pdf"])assert.equal(candidateProofPath({comprovativo_path},school,candidate,"https://x.supabase.co"),null);
});
test("conversion preserves canonical method reference and full amount; unknown amounts or methods are not fabricated",()=>{
  const row=candidateReceivingRow(valid,school,"");
  assert.equal(candidateConversionPayload(row).amount,1000);
  assert.equal(candidateConversionPayload(row).receiving_revision,valid.updated_at);
  assert.equal(candidateConversionPayload(row).confirm_receiving,true);
  assert.equal(candidateConversionPayload(row).escola_id,school);
  assert.equal(candidateConversionPayload(row).referencia,"REF");
  assert.equal(candidateConversionPayload(row).comprovativo_path,valid.pagamento.comprovativo_path);
  for(const patch of [{receiving_revision:null},{valor_enviado:null},{valor_enviado:200},{parcial:true},{metodo:null},{comprovante_url:null},{turma_preferencial_id:null}])assert.throws(()=>candidateConversionPayload({...row,...patch}));
  assert.equal(receivingAmount("1000.50"),1000.50);
  assert.equal(receivingAmount(""),null);
});
test("fair pagination preserves every stable row once across uneven sources",()=>{
  for(const counts of [[0,0],[0,19],[19,0],[2,49],[24,3],[27,27],[3,7,12]])for(const size of [1,4,10,15]){
    const sources=counts.map((n,i)=>Array.from({length:n},(_,j)=>i+":"+j));
    const expected:string[]=[];
    for(let j=0;j<Math.max(...counts);j++)for(const source of sources)if(source[j]!==undefined)expected.push(source[j]!);
    const seen:string[]=[];
    for(let offset=0;offset<expected.length;offset+=size){
      const w=receivingPageWindow(counts,offset,size);
      seen.push(...interleaveReceivingPage(w.order,sources.map((rows,i)=>rows.slice(w.offsets[i]!,w.offsets[i]!+w.sizes[i]!))));
    }
    assert.deepEqual(seen,expected);
  }
});
test("old candidature links lead to Recebimentos and the sidebar exposes no separate inbox",()=>{
  for(const role of ["operacoes","financeiro"] as const)assert.equal(sidebarConfig[role]!.flatMap(x=>[x,...(x.children??[])]).some(x=>x.href.endsWith("/financeiro/candidaturas")),false);
  const route=readFileSync(new URL("../../src/app/escola/[id]/(portal)/financeiro/candidaturas/page.tsx",import.meta.url),"utf8");
  assert.match(route,/financeiro\/recebimentos/);
  assert.match(route,/query\.set\("candidatura"/);
});
