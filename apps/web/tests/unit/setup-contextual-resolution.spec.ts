import assert from "node:assert/strict";
import test from "node:test";
import { feeConfigurationReviews, pendingClassScope, classCourseLabel } from "../../src/lib/setupStateContract";
import { ambientResolutionCandidate, authorizedContextualTarget, contextualFindingPresent, setupFindingDisposition, setupFindingFallback, contextualResolution, contextualResolutionPolicy, feeResolutionPolicy, academicResolutionStep, priceResolutionReason } from "../../src/lib/setupContextualResolution";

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
 assert.doesNotMatch(resolver,/auto-resolve|TeacherAssignmentProposals|Gerar propostas|localStorage|service_role/);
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

test("presentation policy keeps complex and sensitive work out of inline controls",()=>{
 for(const code of ["FINANCE_START_PENDING","HORARIOS_PUBLISH_MISSING","TEACHER_ASSIGNMENT_INCONSISTENCY","ACADEMIC_CURRICULUM_UNPUBLISHED","ACADEMIC_PERIODS_INVALID","NO_AVALIACAO_MODEL","ASSESSMENT_REALIZATION_PENDING","NO_TURMAS"]){
   const policy=contextualResolutionPolicy(code);
   assert.equal(policy?.presentation,"workspace");
   assert.equal(policy?.risk,"high");
   assert.equal(policy?.confirmation,"domain");
 }
 assert.equal(contextualResolutionPolicy("FINANCE_IBAN_MISSING")?.presentation,"modal");
 assert.equal(contextualResolutionPolicy("FINANCE_PRICING_MISSING")?.presentation,"modal");
 for(const code of ["SCHOOL_STATUS_BLOCKED","PORTAL_ALUNO_DISABLED","__proto__","unknown"])assert.equal(contextualResolutionPolicy(code),null);
});
test("popover only for an active catalogue entry and a matching presentation scope",()=>{
 const f={offers:11,matricula_zero:11,confirmacao_zero:1,confirmacao_sem_valor_proprio:10,servico_rematricula:{valor_base:0}};
 const reviews=feeConfigurationReviews(f);
 for(const review of reviews){
   const policy=feeResolutionPolicy(review,f,true);
   assert.equal(policy.presentation,review.code==="rematricula-catalogo"?"popover":"workspace");
   assert.equal(feeResolutionPolicy(review,f,false).presentation,"workspace");
 }
 const renewal=reviews.find(r=>r.code==="rematricula-catalogo")!;
 assert.equal(feeResolutionPolicy(renewal,{...f,servico_rematricula:null},true).presentation,"workspace");
 assert.equal(feeResolutionPolicy(renewal,{...f,servico_rematricula:{valor_base:-1}},true).presentation,"workspace");
 assert.equal(feeResolutionPolicy(renewal,{...f,servico_rematricula:{valor_base:1200}},true).presentation,"workspace");
 const inline=feeResolutionPolicy(renewal,f,true);
 assert.equal(inline.confirmation,"explicit-submit");
 assert.equal(inline.risk,"medium");
});

test("ambient only surfaces real, relevant active-year findings on authorized landing pages",()=>{
 const path="/escola/school/operacoes/professores";
 const state={escola_id:"school",actor_id:"actor",ano_letivo_id:"year",ano_letivo_ativo:true,ano_letivo:2026,operational_readiness:{ok:true,ano_letivo:2026,blockers:[{code:"TEAM_TEACHERS_MISSING",title:"Professores por cadastrar",detail:"Faltam professores."}],resolution:{session_id:"year",active:true,prices:[],teachers:{registered:0,checks:[],classes:[]}}}};
 assert.equal(ambientResolutionCandidate(state,path)?.code,"TEAM_TEACHERS_MISSING");
 for(const route of ["financeiro/recebimentos","notas","turmas/123/editar","professores/123","rematricula/janelas","turmas"])assert.equal(ambientResolutionCandidate(state,"/escola/school/operacoes/"+route),null);
 assert.equal(ambientResolutionCandidate({...state,ano_letivo_ativo:false},path),null);
 assert.equal(ambientResolutionCandidate({...state,operational_readiness_unavailable:true},path),null);
 assert.equal(ambientResolutionCandidate({...state,operational_readiness:{...state.operational_readiness,blockers:[]},blockers:state.operational_readiness.blockers},path),null);
});

test("every emitted institutional finding has an explicit presentation disposition",async()=>{
 const {readFileSync}=await import("node:fs");
 const sql=readFileSync(new URL("../../../../supabase/migrations/20280128000300_school_setup_resolution_snapshot.sql",import.meta.url),"utf8");
 const codes=[...new Set([...sql.matchAll(/'code'\s*,\s*'([A-Z][A-Z_0-9]+)'/g)].map(x=>x[1]))];
 assert.equal(codes.length,36);
 for(const code of codes)assert.notEqual(setupFindingDisposition(code).owner,"unverified",code);
 for(const code of ["SCHOOL_STATUS_BLOCKED","PORTAL_ALUNO_DISABLED"])assert.equal(setupFindingDisposition(code).mode,"information");
 assert.equal(setupFindingDisposition("UNKNOWN").owner,"unverified");
 assert.equal(setupFindingDisposition("PORTAL_PROFESSOR_BLOCKED").mode,"dependency");
 assert.equal(setupFindingFallback("ACADEMIC_YEAR_MISSING",{ano_letivo_id:null,onboarding_finalizado:false})?.path,"/admin/configuracoes?setup=wizard");
 assert.equal(setupFindingFallback("ACADEMIC_TURMAS_INVALID",{ano_letivo_id:"year",ano_letivo_ativo:true,onboarding_finalizado:true})?.path,"/admin/turmas");
 assert.equal(setupFindingFallback("ACADEMIC_TURMAS_INVALID",{ano_letivo_id:"year",ano_letivo_ativo:false,onboarding_finalizado:true}),null);
});
test("a present but unresolvable price finding is not resolved",()=>{
 const state={escola_id:"school",actor_id:"actor",ano_letivo_id:"year",ano_letivo_ativo:true,ano_letivo:2026,operational_readiness:{ok:true,ano_letivo:2026,blockers:[{code:"FINANCE_PRICING_MISSING",title:"Propinas"}],metrics:{ofertas_sem_preco:0},resolution:{session_id:"year",active:true,prices:[]}}};
 assert.equal(authorizedContextualTarget(state,["FINANCE_PRICING_MISSING"]),null);
 assert.equal(contextualFindingPresent(state,["FINANCE_PRICING_MISSING"]),true);
 assert.equal(authorizedContextualTarget({...state,operational_readiness_unavailable:true},["FINANCE_PRICING_MISSING"]),null);
});

test("price navigation cannot substitute the active year for an explicit destination",async()=>{
 const {selectPriceSession}=await import("../../src/lib/financeiro/price-rule-form");
 const sessions=[{id:"active",status:"ativa"},{id:"destination",status:"planeada"}];
 assert.equal(selectPriceSession(sessions,null),"active");
 assert.equal(selectPriceSession(sessions,"destination"),"destination");
 for(const invalid of ["","foreign","deleted"])assert.equal(selectPriceSession(sessions,invalid),"");
 const {readFileSync}=await import("node:fs");
 const page=readFileSync(new URL("../../src/app/escola/[id]/(portal)/financeiro/tabelas-mensalidade/page.tsx",import.meta.url),"utf8");
 const editor=readFileSync(new URL("../../src/components/financeiro/PropinasPrecosClient.tsx",import.meta.url),"utf8");
 assert.match(page,/initialSessionId=\{initialSessionId\}/);
 assert.match(editor,/!targetUnavailable && !loading/);
 assert.match(editor,/disabled=\{loading \|\| busy \|\| initialSessionId!=null\}/);
});


test("ambient skips deferred or already shown findings without starving another eligible finding",()=>{
 const path="/escola/school/operacoes/professores";
 const state={escola_id:"school",actor_id:"actor",ano_letivo_id:"year",ano_letivo_ativo:true,ano_letivo:2026,operational_readiness:{ok:true,ano_letivo:2026,blockers:[{code:"TEAM_TEACHERS_MISSING",title:"Professores por cadastrar",detail:"Faltam professores."},{code:"TEAM_TEACHER_CONSISTENCY",title:"Vínculos por conferir",detail:"Conferir docentes."}],resolution:{session_id:"year",active:true,prices:[],teachers:{registered:0,checks:[],classes:[]}}}};
 assert.equal(ambientResolutionCandidate(state,path,()=>false),null);
 assert.equal(ambientResolutionCandidate(state,path,code=>code==="TEAM_TEACHER_CONSISTENCY")?.code,"TEAM_TEACHER_CONSISTENCY");
 assert.equal(ambientResolutionCandidate(state,path,code=>code==="FINANCE_PRICING_MISSING"),null);
 assert.equal(ambientResolutionCandidate({...state,operational_readiness_unavailable:true},path,()=>true),null);
});


test("assist presents plain-language observations from canonical facts",()=>{
 const path="/escola/school/operacoes/professores";
 const state={escola_id:"school",actor_id:"actor",ano_letivo_id:"year",ano_letivo_ativo:true,ano_letivo:2026,operational_readiness:{ok:true,ano_letivo:2026,blockers:[{code:"TEAM_TEACHERS_MISSING",title:"Professores",detail:"Faltam professores."}],resolution:{session_id:"year",active:true,prices:[],teachers:{registered:0,checks:[],classes:[]}}}};
 const suggestion=ambientResolutionCandidate(state,path);
 assert.match(suggestion?.detail??"",/professores registados/);
 assert.equal(suggestion?.actionLabel,"Gerir professores");
 assert.equal(ambientResolutionCandidate({...state,operational_readiness_unavailable:true},path),null);
});


test("school-facing price terminology preserves course and class identity without misleading counts",()=>{
 const first={curso_id:"humanas",curso_nome:"Ciências Humanas",classe_id:"10",classe_nome:"10.ª classe"};
 const second={...first,classe_id:"11",classe_nome:"11.ª classe"};
 const other={...first,curso_id:"economicas",curso_nome:"Ciências Económico-Jurídicas"};
 assert.equal(classCourseLabel(first),"10.ª classe · Ciências Humanas");
 assert.equal(pendingClassScope([first],1),"10.ª classe · Ciências Humanas");
 assert.equal(pendingClassScope([first,second],2),"2 classes");
 assert.equal(pendingClassScope([first,other],2),"classes de diferentes cursos");
 assert.equal(pendingClassScope([first,first],2),null);
 assert.equal(pendingClassScope([first],3),null);
 assert.equal(pendingClassScope([{...first,classe_id:null}],1),null);
 assert.equal(pendingClassScope([],0),null);
});
