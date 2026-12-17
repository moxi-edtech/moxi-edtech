import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {projectMedOperationalEvidence} from "../../src/lib/academic-calendar/med-activity-evidence";
const read=(p:string)=>readFileSync(new URL("../../"+p,import.meta.url),"utf8");
test("council evidence is independent of grades and publication and counts periods not revisions",()=>{
 const input={frequencias:null,avaliacoesPublicadas:null,notas:0,pautas:[],periodIds:["p"],finalPeriodId:"p",resultadosExame:null,pedidosReapreciacao:null,encerramentoDocumentado:null};
 const result=projectMedOperationalEvidence({...input,conselhosDocumentados:1});
 assert.equal(result.find(r=>r.atividade==="CONSELHOS")?.registos,1);
 assert.equal(result.find(r=>r.atividade==="CLASSIFICACAO")?.registos,0);
 assert.equal(result.find(r=>r.atividade==="PAUTAS")?.registos,0);
 assert.equal(projectMedOperationalEvidence(input).find(r=>r.atividade==="CONSELHOS")?.estado,"nao_confirmado");
});
test("council minutes is an on-demand activity, not a setup blocker; only the RPC writes",()=>{
 const ui=read("src/app/escola/[id]/(portal)/admin/configuracoes/_components/SistemaStatusContent.tsx");
 const panel=read("src/components/academico/CouncilMinutesPanel.tsx");
 const route=read("src/app/api/escola/[id]/conselhos/route.ts");
 assert.match(ui,/aria-label="Acompanhamento académico"[\s\S]*?kind:"council-minutes"/);
 assert.match(panel,/expected_id:current\?\.id\?\?null/);
 assert.match(panel,/closeGuardRef.current=\(\)=>Boolean\(draft\|\|lock.current\)/);
 assert.match(route,/rpc\("school_council_minutes_v1"/);
 assert.doesNotMatch(route,/\.from\(|service_role|console\.log/);
});
