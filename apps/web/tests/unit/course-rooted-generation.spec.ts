import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
test("onboarding confirms capacity before any provisioning and binds it to course idempotency",()=>{
 const wizard=read("components/escola/onboarding/AcademicSetupWizard.tsx");
 const route=read("app/api/escolas/[id]/onboarding/core/finalize/route.ts");
 assert.match(wizard,/<ClassCapacityField value=\{generationCapacity\}/);
 assert.match(wizard,/const capacidadeMaxima\s*=\s*parseClassCapacity\(generationCapacity\)/);
 assert.match(wizard,/tipo: "academico",[\s\S]*?anoLetivo,\s*capacidadeMaxima,/);
 assert.ok(route.indexOf("payload.capacidadeMaxima===undefined")<route.indexOf("p_action: 'begin'"));
 assert.match(route,/p_curso_id: cursoId,[\s\S]*?capacidadeMaxima: payload.capacidadeMaxima/);
 assert.match(route,/stableKey\('turmas', cursoId, \{capacidadeMaxima:payload.capacidadeMaxima,turmas:turmasPayload\}\)/);
});
test("course generation rejects implicit or unrelated classes and requires explicit capacity",()=>{
 const route=read("app/api/escola/[id]/admin/turmas/generate/route.ts");
 assert.match(route,/capacidadeMaxima: z.number\(\).int\(\).min\(1\).max\(80\),/);
 assert.match(route,/Todas as classes devem pertencer ao curso seleccionado/);
 assert.match(route,/if\(classIds.size===0\)return/);
 assert.match(route,/\.eq\('ativo',true\)/);
 const publish=read("app/api/escola/[id]/admin/curriculo/publish/route.ts");
 assert.match(publish,/const shouldGenerateTurmas = autoGenerateTurmas/);
 assert.match(publish,/capacity_confirmation_required/);
 assert.match(publish,/capacidadeMaxima:generationCapacity/);
});

test("academic provisioning does not silently choose financial dates or write schedules",()=>{
 const onboarding=read("app/api/escolas/[id]/onboarding/core/finalize/route.ts");
 const publish=read("app/api/escola/[id]/admin/curriculo/publish/route.ts");
 assert.match(onboarding,/diaVencimento: z.number\(\).int\(\).min\(1\).max\(28\).optional\(\)/);
 const validation=onboarding.indexOf("ONBOARDING_FINANCE_CONFIRM_REQUIRED");
 assert.ok(validation>=0 && validation<onboarding.indexOf("p_action: 'begin'"));
 assert.doesNotMatch(onboarding,/diaVencimento\s*\|\||diaVencimento\s*\?\?\s*10/);
 assert.match(onboarding,/await readOperationalBase\(/);
 for(const route of [onboarding,publish]){
   assert.doesNotMatch(route,/buildDefaultSlots|buildBaseHorarioAssignments|upsert_quadro_horarios_versao_atomic|ensure_horario_versao|horario_auto_configurar_cargas/);
 }
 assert.match(publish,/draft_turmas: \[\]/);
});

test("finance is committed once with a confirmed snapshot and a versioned contract",()=>{
 const route=read("app/api/escolas/[id]/onboarding/core/finalize/route.ts");
 const begin=route.indexOf("p_action: 'begin'");
 const commit=route.indexOf("p_action:'commit'");
 assert.ok(route.indexOf("ONBOARDING_FINANCE_CONFIRM_REQUIRED")<begin);
 assert.ok(route.indexOf("dueByScope.size !== keys.size")<begin);
 assert.ok(route.indexOf("started.finance_contract !== 2")>begin);
 assert.ok(route.indexOf("started.finance_contract !== 2")<commit);
 assert.match(route,/p_finance:\{[^\n]+due:finance\?\.due,expected:finance\?\.expected/);
 assert.match(route,/committed\?\.summary\?\.finance\?\.ok !== true/);
 assert.doesNotMatch(route,/set_school_tuition_due_policy/);
});
