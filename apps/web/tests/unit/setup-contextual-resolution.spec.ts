import assert from "node:assert/strict";
import test from "node:test";
import { authorizedContextualTarget, contextualResolution, academicResolutionStep, priceResolutionReason } from "../../src/lib/setupContextualResolution";

test("known blockers reuse the canonical resolution workspace", () => {
  assert.equal(contextualResolution("FINANCE_PRICING_MISSING"), "prices");
  assert.equal(contextualResolution("FINANCE_ZERO_PRICE_REVIEW"), "prices");
  assert.equal(contextualResolution("FINANCE_START_PENDING"), "financial-start");
  for(const code of ["TEAM_TEACHERS_MISSING","TEAM_TEACHER_CONSISTENCY","TEACHER_ASSIGNMENTS_MISSING","TEACHER_ASSIGNMENT_INCONSISTENCY"])assert.equal(contextualResolution(code),"teachers");
  assert.equal(contextualResolution("FINANCE_IBAN_MISSING"), "banking");
  assert.equal(contextualResolution("NO_AVALIACAO_MODEL"), "evaluation");
  assert.equal(contextualResolution("HORARIOS_SLOTS_MISSING"),"timetables");
  assert.equal(contextualResolution("HORARIOS_PUBLISH_MISSING"),"timetables");
  assert.equal(contextualResolution("ASSESSMENT_REALIZATION_PENDING"),"assessment-realization");
  assert.equal(contextualResolution("ACADEMIC_YEAR_MISSING"), "calendar");
  assert.equal(academicResolutionStep("ACADEMIC_YEAR_MISSING"), 1);
  assert.equal(academicResolutionStep("NO_CURRICULO_PUBLISHED"), 3);
  assert.equal(academicResolutionStep("NO_TURMAS"), 5);
});
test("unknown and platform-owned blockers cannot open a school mutation form", () => {
  for (const code of [undefined, "SCHOOL_STATUS_BLOCKED", "PORTAL_ALUNO_DISABLED", "unknown", "__proto__"]) assert.equal(contextualResolution(code), null);
});

test("price pending reason distinguishes valid inherited values, missing dates and free review", () => {
  assert.equal(priceResolutionReason(undefined), "preco");
  assert.equal(priceResolutionReason({valor_mensalidade: 12000, dia_vencimento: 10}), null);
  assert.equal(priceResolutionReason({valor_mensalidade: 12000, dia_vencimento: null}), "preco");
  assert.equal(priceResolutionReason({valor_mensalidade: 0, dia_vencimento: 10}), "gratuidade");
  assert.equal(priceResolutionReason({valor_mensalidade: 0, dia_vencimento: 10, propina_zero_confirmada: true}), null);
  assert.equal(priceResolutionReason({valor_mensalidade: 0, dia_vencimento: null}), "preco");
  assert.equal(priceResolutionReason({valor_mensalidade: -1, dia_vencimento: 10}), "preco");
});


test("teacher resolver shares the registration and canonical assignment components without automatic assignment",async()=>{
 const {readFileSync}=await import("node:fs");
 const resolver=readFileSync(new URL("../../src/components/professores/PendingTeacherResolution.tsx",import.meta.url),"utf8");
 const page=readFileSync(new URL("../../src/app/escola/[id]/(portal)/professores/page.tsx",import.meta.url),"utf8");
 const registration=readFileSync(new URL("../../src/components/professores/TeacherRegistrationForm.tsx",import.meta.url),"utf8");
 assert.match(resolver,/<TeacherRegistrationForm/);
 assert.match(page,/<TeacherRegistrationForm/);
 assert.match(resolver,/<TurmaAtribuirProfessoresModal embedded/);
 assert.match(resolver,/t.conflicts===0/);
 assert.doesNotMatch(resolver,/auto-resolve|localStorage|service_role/);
 assert.doesNotMatch(registration,/localStorage|1990-01-01/);
 assert.match(registration,/submitting.current/);
});

test("teacher repair is explicit and calendar exposes the actual effective deadline",async()=>{
 const {readFileSync}=await import("node:fs");
 const read=(path:string)=>readFileSync(new URL("../../"+path,import.meta.url),"utf8");
 assert.equal(contextualResolution("TEACHER_ASSIGNMENT_MIRROR_PENDING"),"teachers");
 const repair=read("src/components/professores/TeacherLinkRepair.tsx");
 assert.match(repair,/owner:selected.owner/);
 assert.match(repair,/Confirma que este docente está habilitado/);
 const calendar=read("src/components/escola/settings/PendingCalendarResolution.tsx");
 assert.match(calendar,/prazo_efectivo_em\?\?effectiveGradeDeadline/);
 assert.match(calendar,/Após ajuste:/);
 assert.match(calendar,/uma data prevista não autoriza alterações de notas/);
});

test("conflicting teachers require a selected owner and expected pair; offering deadlines remain shared",async()=>{
 const {readFileSync}=await import("node:fs");
 const repair=readFileSync(new URL("../../src/components/professores/TeacherLinkRepair.tsx",import.meta.url),"utf8");
 const api=readFileSync(new URL("../../src/app/api/escola/[id]/admin/setup/teacher-repair/route.ts",import.meta.url),"utf8");
 const calendar=readFileSync(new URL("../../src/components/escola/settings/PendingCalendarResolution.tsx",import.meta.url),"utf8");
 assert.match(repair,/expected:selected.expected/);
 assert.match(api,/p_expected:input.action/);
 assert.match(calendar,/p.grade_deadlines/);
 assert.match(calendar,/Não constituem prazos próprios de classificação/);
});

test("global host accepts only an actual authorised active-year finding",()=>{
 const state={escola_id:"school",actor_id:"actor",ano_letivo_id:"year",ano_letivo_ativo:true,ano_letivo:2026,operational_readiness:{ok:true,ano_letivo:2026,blockers:[{code:"FINANCE_PRICING_MISSING",title:"Propinas"}],metrics:{ofertas_sem_preco:1},resolution:{session_id:"year",active:true,prices:[]}}};
 assert.equal(authorizedContextualTarget(state,["FINANCE_PRICING_MISSING"])?.kind,"prices");
 assert.equal(authorizedContextualTarget(state,["FINANCE_PRICING_MISSING"])?.expectedCount,1);
 assert.equal(authorizedContextualTarget(state,["FINANCE_ZERO_PRICE_REVIEW"]),null);
 assert.equal(authorizedContextualTarget({...state,ano_letivo_ativo:false},["FINANCE_PRICING_MISSING"]),null);
 assert.equal(authorizedContextualTarget({...state,ano_letivo_id:"other"},["FINANCE_PRICING_MISSING"]),null);
 assert.equal(authorizedContextualTarget(state,["SCHOOL_STATUS_BLOCKED"]),null);
});
