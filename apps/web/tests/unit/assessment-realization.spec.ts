import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {realizationState} from "../../src/lib/academico/assessment-realization";
const event={id:"event",data:"2026-12-08",inicio:"09:00",fim:"10:00:00",estado:"publicado",published_at:"2026-12-01T10:00:00Z",updated_at:"2026-12-01T10:00:00Z",realizacao_confirmada_em:null};
test("Luanda due time is not evidence of realization",()=>{
 assert.equal(realizationState(event,new Date("2026-12-08T08:59:59Z")),"agendada");
 assert.equal(realizationState(event,new Date("2026-12-08T09:00:00Z")),"por_confirmar");
 assert.equal(realizationState({...event,fim:null},new Date("2026-12-08T22:59:59Z")),"agendada");
 assert.equal(realizationState({...event,fim:null},new Date("2026-12-08T23:00:00Z")),"por_confirmar");
 assert.equal(realizationState({...event,realizacao_confirmada_em:"2026-12-08T10:00:00Z"}),"realizada");
 assert.equal(realizationState({...event,estado:"cancelado"}),"cancelada");
 assert.equal(realizationState({...event,estado:"rascunho"}),"rascunho");
 assert.equal(realizationState({...event,realizacao_confirmada_em:undefined}),"indisponivel");
});
test("both entrypoints share explicit confirmation and CAS; no grade or schedule mutation",()=>{
 const read=(p:string)=>readFileSync(new URL("../../"+p,import.meta.url),"utf8");
 const panel=read("src/components/academico/AssessmentRealizationPanel.tsx");
 const agenda=read("src/components/academico/CalendarioAvaliacoesClient.tsx");
 const api=read("src/app/api/escola/[id]/calendario-avaliacoes/route.ts");
 const action=read("src/components/academico/AssessmentRealizationAction.tsx");
 assert.match(panel,/<AssessmentRealizationAction/);
 assert.match(agenda,/<AssessmentRealizationAction/);
 assert.match(action,/expected:row.updated_at/);
 assert.match(api,/\.eq\("updated_at",input.expected\)/);
 assert.match(api,/\.order\("id"\)\.limit\(50\)/);
 assert.match(api,/next_cursor:rows.length===50\?items\[49\].id:null/);
 assert.doesNotMatch(api,/\.from\("(?:notas|avaliacoes)"\)|service_role/);
});
