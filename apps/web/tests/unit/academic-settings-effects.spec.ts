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
 const save=page.slice(page.indexOf('async function savePreferences()'),page.indexOf('const shown ='));
 assert.match(save,/scope: "operacional"/);
 assert.doesNotMatch(save,/modelo_avaliacao|avaliacao_config/);
 const operational=route.slice(route.indexOf("if (payload.scope === 'operacional')"),route.indexOf("const defaultModel = await resolveDefaultModel",route.indexOf("if (payload.scope === 'operacional')")));
 assert.match(operational,/p_modelo_avaliacao: null,[\s\S]*p_avaliacao_config: null,[\s\S]*p_modelo_id: null/);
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
test("model identity is returned explicitly and no synthetic onboarding model is silently chosen",()=>{
 const route=read("src/app/api/escola/[id]/admin/configuracoes/avaliacao-frequencia/route.ts");
 assert.match(route,/modelo_avaliacao_id: defaultModel\?\.schoolModel/);
 assert.match(route,/data.modelo_avaliacao_id !== requestedModelRef/);
 const wizard=read("src/components/escola/onboarding/AcademicSetupWizard.tsx");
 assert.match(wizard,/modelo_avaliacao_id \?\? configJson\?\.data\?\.modelo_avaliacao/);
 assert.doesNotMatch(wizard,/nome: "Modelo Simplificado"/);
});
