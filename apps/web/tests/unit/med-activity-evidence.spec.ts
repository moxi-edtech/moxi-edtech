import test from "node:test";
import assert from "node:assert/strict";
import { projectMedOperationalEvidence,hasOfficialAnnualPauta } from "../../src/lib/academic-calendar/med-activity-evidence";
const doc={tipo:"anual",status:"SUCCESS",pdf_path:"final.pdf",periodo_letivo_id:"p3",generated_at:"2020-07-16T08:00:00Z",updated_at:"2020-07-16T09:00:00Z"};
const empty={frequencias:null,avaliacoesPublicadas:null,notas:null,pautas:null,periodIds:["p1","p2","p3"],finalPeriodId:"p3",resultadosExame:null,pedidosReapreciacao:null,encerramentoDocumentado:null};
test("all seven activities preserve unknown, partial and actual evidence independently",()=>{
  const result=projectMedOperationalEvidence({...empty,frequencias:0,avaliacoesPublicadas:3,notas:12,pautas:[{...doc,tipo:"trimestral"}],resultadosExame:1});
  assert.equal(result.length,7);
  assert.equal(result.find(r=>r.atividade==="LECTIVAS")?.estado,"sem_registo_visivel");
  assert.equal(result.find(r=>r.atividade==="AVALIACOES")?.estado,"evidencia_registada");
  assert.equal(result.find(r=>r.atividade==="CONSELHOS")?.estado,"nao_confirmado");
  assert.equal(result.find(r=>r.atividade==="PAUTAS")?.estado,"evidencia_registada");
  assert.equal(result.find(r=>r.atividade==="ENCERRAMENTO")?.estado,"nao_confirmado");
  assert.ok(result.every(r=>r.estado!=="conclusao_documentada"));
});
test("annual publication is exact; closed enrollment evidence is independent",()=>{
  for(const invalid of [{...doc,tipo:"trimestral"},{...doc,periodo_letivo_id:"p2"},{...doc,status:"FAILED"},{...doc,updated_at:null}])assert.equal(hasOfficialAnnualPauta([invalid],"p3"),false);
  assert.equal(hasOfficialAnnualPauta([doc],"p3"),true);
  const result=projectMedOperationalEvidence({...empty,pautas:[doc]});
  assert.equal(result.find(r=>r.atividade==="PAUTAS")?.estado,"conclusao_documentada");
  assert.equal(result.find(r=>r.atividade==="ENCERRAMENTO")?.estado,"nao_confirmado");
  assert.equal(projectMedOperationalEvidence({...empty,encerramentoDocumentado:true}).find(r=>r.atividade==="ENCERRAMENTO")?.estado,"conclusao_documentada");
});

test("confirmed realization is independent of scheduling and classification",()=>{
 const result=projectMedOperationalEvidence({...empty,avaliacoesPublicadas:5,avaliacoesRealizadas:2,notas:0});
 assert.equal(result.find(r=>r.atividade==="AVALIACOES")?.registos,2);
 assert.equal(result.find(r=>r.atividade==="AVALIACOES")?.estado,"evidencia_registada");
 assert.equal(result.find(r=>r.atividade==="CLASSIFICACAO")?.estado,"sem_registo_visivel");
 const none=projectMedOperationalEvidence({...empty,avaliacoesPublicadas:5,avaliacoesRealizadas:0});
 assert.equal(none.find(r=>r.atividade==="AVALIACOES")?.registos,0);
});
