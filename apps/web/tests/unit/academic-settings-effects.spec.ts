import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(p:string)=>readFileSync(p,"utf8");
test("school preference route authorizes the resolved UUID and the UI confirms committed data",()=>{
 const route=read("src/app/api/escola/[id]/admin/configuracoes/avaliacao-frequencia/route.ts");
 assert.match(route,/resolveEscolaIdForUser\(client, userId, requestedEscolaId\)/);
 assert.match(route,/authorizePedagogicalOperation\([\s\S]*?client, escolaId, userId, 'academic.settings.manage'/);
 assert.match(route,/escolaId:escolaId!/);
 assert.doesNotMatch(route,/escolaId === requestedEscolaId/);
 const page=read("src/app/escola/[id]/(portal)/admin/configuracoes/avaliacao/AvaliacaoUnificadaClient.tsx");
 assert.match(page,/json\?\.data\?\.ok !== true/);
 assert.match(page,/Preferências guardadas/);
 assert.match(page,/regras já fixadas nas turmas não são substituídas/);
 assert.doesNotMatch(page,/recalculará automaticamente as médias/);
});
test("reopening reads exact year, curricular subject and term; stale approval cannot unlock another scope",()=>{
 const route=read("src/app/api/professor/notas/reabertura/route.ts");
 assert.match(route,/if \(scoped\) query = query.eq\("turma_id",turmaId!\).eq\("ano_letivo_id",yearId!\)[\s\S]*?\.eq\("disciplina_catalogo_id",disciplinaId!\).eq\("trimestre",Number\(trimestre\)\)/);
 assert.match(route,/resolveProfessorAcademicContext\(\{supabase,escolaId,userId:user.id,[\s\S]*?requireActiveYear:true/);
 assert.match(route,/offering.avaliacao_disciplina_id===selected.disciplina_id/);
 const ui=read("src/components/professor/ProfessorGradesWorkspace.tsx");
 assert.match(ui,/setReopenAuthorizedScope\(payload.can_edit === true \? key : null\)/);
 assert.match(ui,/reopenAuthorizedScope === currentReopeningScope && reopenRequest\?\.status/);
 assert.match(ui,/if \(!controller.signal.aborted\) setReopenAuthorizedScope\(null\)/);
});
