import assert from "node:assert/strict";
import test from "node:test";
import {
  groupSetupBlockersByArea,
  isSchoolOperational,
  mergeSetupBlockers,
  operationalAreaStates,
  operationalTuitionPendingCount,
  operationalFeeConfiguration,
  feeConfigurationReviews,
  setupBlockerOwner,
  setupProgressFromBadges,
  setupStepSummary,
  sortSetupBlockers,
} from "../../src/lib/setupStateContract";
import { CONFIG_MODULES, configModulePath } from "../../src/lib/config/configModules";

test("Zinga reference: a completed academic setup is not operational readiness", () => {
  const progress = setupProgressFromBadges({
    ano_letivo_ok: true, periodos_ok: true, avaliacao_ok: true,
    curriculo_published_ok: true, turmas_ok: true,
  });
  assert.equal(progress, 100);
  assert.equal(isSchoolOperational({ ok: true, summary: { academico_ok: true, financeiro_ok: false, equipe_ok: false, horarios_ok: false, operational_ok: false } }), false);
  assert.equal(isSchoolOperational({ ok: true, summary: { operational_ok: true } }), true);
  assert.equal(isSchoolOperational({ summary: { operational_ok: true } }), false);
  assert.equal(isSchoolOperational(null), false);
});

test("duplicate blocker codes retain the canonical operational explanation and CTA", () => {
  const items = mergeSetupBlockers(
    [{ code: "HORARIOS_PUBLISH_MISSING", title: "Horários", severity: "high" }],
    [{ code: "HORARIOS_PUBLISH_MISSING", detail: "Por publicar", fix_cta: { href: "/horarios/quadro", label: "Publicar" } }, { code: "TEAM_TEACHERS_MISSING", title: "Professores" }]
  );
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], { code: "HORARIOS_PUBLISH_MISSING", title: "Horários", severity: "high", detail: "Por publicar", fix_cta: { href: "/horarios/quadro", label: "Publicar" } });
  assert.equal(items[1].code, "TEAM_TEACHERS_MISSING");
});

test("unknown or empty readiness is never a success", () => {
  assert.equal(setupProgressFromBadges(), 0);
  assert.deepEqual(mergeSetupBlockers(), []);
  assert.equal(isSchoolOperational({ ok: false, summary: { operational_ok: true } }), false);
});

test("academic configuration is reported as steps, never as operational completion", () => {
  const summary = setupStepSummary({
    ano_letivo_ok: true,
    periodos_ok: true,
    avaliacao_ok: true,
    curriculo_published_ok: true,
    turmas_ok: true,
  });
  assert.equal(summary.completed, 5);
  assert.equal(summary.total, 5);
  assert.deepEqual(summary.steps.map((step) => step.ok), [true, true, true, true, true]);
  assert.equal(setupStepSummary({ ano_letivo_ok: true }).completed, 1);
  assert.equal(setupStepSummary({ ano_letivo_ok: null as unknown as boolean }).completed, 0);
});

test("operational areas without reported readiness stay unknown", () => {
  const unknown = operationalAreaStates(null);
  assert.equal(unknown.length, 5);
  assert.deepEqual(unknown.map((area) => area.ok), [null, null, null, null, null]);
  const mixed = operationalAreaStates({
    ok: true,
    summary: { academico_ok: true, financeiro_ok: false, equipe_ok: true, horarios_ok: false, portais_ok: true },
  });
  assert.deepEqual(mixed.map((area) => area.ok), [true, false, true, false, true]);
});

test("blockers are ordered by severity and grouped by area", () => {
  const sorted = sortSetupBlockers([
    { code: "A", severity: "medium", area: "financeiro", title: "Média" },
    { code: "B", severity: "critical", area: "academico", title: "Crítica" },
    { code: "C", severity: "high", area: "financeiro", title: "Alta" },
  ]);
  assert.deepEqual(sorted.map((blocker) => blocker.code), ["B", "C", "A"]);
  const groups = groupSetupBlockersByArea(sorted);
  assert.deepEqual(groups.map((group) => group.area), ["academico", "financeiro"]);
  assert.deepEqual(groups[1].items.map((blocker) => blocker.code), ["C", "A"]);
});

test("platform-owned blockers are distinguished from school actions", () => {
  assert.equal(setupBlockerOwner({ code: "SCHOOL_STATUS_BLOCKED" }), "klasse");
  assert.equal(setupBlockerOwner({ code: "PORTAL_ALUNO_DISABLED" }), "klasse");
  assert.equal(setupBlockerOwner({ code: "FINANCE_PRICING_MISSING" }), "escola");
  assert.equal(setupBlockerOwner({ title: "Sem código" }), "escola");
});

test("settings navigation has one canonical destination per module", () => {
  const paths = CONFIG_MODULES.map(configModulePath);
  assert.equal(new Set(paths).size, paths.length);
  const menuPaths = CONFIG_MODULES.filter((module) => module.menu).map(configModulePath);
  assert.equal(new Set(menuPaths).size, menuPaths.length);
  assert.ok(menuPaths.includes("/admin/configuracoes/sistema"));
  assert.ok(menuPaths.includes("/financeiro/tabelas-mensalidade"));
  assert.equal(menuPaths.includes("/admin/configuracoes/mensalidades"), false);
  for (const quick of CONFIG_MODULES.filter((module) => module.quick)) {
    assert.equal(menuPaths.includes(configModulePath(quick)), false, `${quick.id} is duplicated in menu and quick access`);
  }
});

test("published curricula never require a new draft; optional reviews are not blockers", async () => {
  const { schoolStatusFindings } = await import("../../src/lib/setupStateContract");
  const draft = { code:"NO_CURRICULO_DRAFT", severity:"P1",title:"Currículo rascunho ausente" };
  const missing = { code:"ACADEMIC_OFFER_CURRICULUM_MISSING",severity:"high",detail:"2 turmas sem currículo" };
  const rooms = { code:"ACADEMIC_ROOMS_REVIEW",severity:"medium",detail:"27 turmas sem sala fixa" };
  const finance = { code:"FINANCE_START_PENDING",severity:"high",detail:"782 matrículas por confirmar" };
  const result = schoolStatusFindings({curriculo_published_ok:true},[draft],{ok:true,blockers:[rooms,finance]});
  assert.deepEqual(result.pending.map(b=>b.code),["FINANCE_START_PENDING"]);
  assert.deepEqual(result.advisory.map(b=>b.code),["ACADEMIC_ROOMS_REVIEW"]);
  assert.equal(result.pending[0].detail,finance.detail);
  assert.equal(result.advisory[0].detail,rooms.detail);
  const partial = schoolStatusFindings({curriculo_published_ok:false},[draft],{ok:true,blockers:[missing]});
  assert.equal(partial.pending.length,2);
  assert.ok(partial.pending.some(b=>b.code===missing.code));
  assert.equal(schoolStatusFindings(undefined,[draft]).pending.length,1);
});

test("teacher portal depends on registration and follows the primary tasks", async () => {
  const { schoolStatusFindings } = await import("../../src/lib/setupStateContract");
  const {pending} = schoolStatusFindings(undefined, [], {ok:true,blockers:[
    {code:"TEAM_TEACHERS_MISSING",severity:"high"},
    {code:"PORTAL_PROFESSOR_BLOCKED",severity:"high"},
    {code:"FINANCE_START_PENDING",severity:"high",detail:"23 matrículas aguardam confirmação"},
  ]});
  assert.deepEqual(pending.map(b=>b.code),["TEAM_TEACHERS_MISSING","FINANCE_START_PENDING","PORTAL_PROFESSOR_BLOCKED"]);
  assert.equal(pending[1].detail,"23 matrículas aguardam confirmação");
});

test("ongoing assessments never count towards configuration or onboarding readiness",async()=>{
 const {schoolStatusFindings}=await import("../../src/lib/setupStateContract");
 const badges={ano_letivo_ok:true,periodos_ok:true,avaliacao_ok:true,curriculo_published_ok:true,turmas_ok:true};
 const event={code:"ASSESSMENT_REALIZATION_PENDING",severity:"medium",title:"Realização por confirmar"};
 const base={ok:true,summary:{operational_ok:true}};
 const before=schoolStatusFindings(badges,[],base);
 const after=schoolStatusFindings(badges,[],{...base,resolution:{session_id:"active",active:true,prices:[],academic_followups:[event]}});
 assert.equal(setupProgressFromBadges(badges),100);
 assert.equal(isSchoolOperational(base),true);
 assert.deepEqual(before.pending,after.pending);
 assert.deepEqual(after.pending,[]);
 assert.deepEqual(after.advisory,[]);
 assert.deepEqual(after.academic,[{...event,title:"Avaliações por confirmar",detail:"Há avaliações previstas que ainda precisam de confirmação de realização."}]);
 const legacy=schoolStatusFindings(badges,[],{...base,blockers:[event]});
 assert.deepEqual(legacy.pending,[]);
 assert.deepEqual(legacy.academic,[{...event,title:"Avaliações por confirmar",detail:"Há avaliações previstas que ainda precisam de confirmação de realização."}]);
});

 test("tuition count is the canonical annual projection, not a count of other fees",()=>{
  const readiness={ok:true,escola_id:"a",ano_letivo:2026,metrics:{ofertas_sem_preco:0,ofertas_preco_zero_revisao:0,matricula_zero:11,rematricula_ausente:11}};
  assert.equal(operationalTuitionPendingCount(readiness,"a",2026),0);
  assert.equal(operationalTuitionPendingCount({...readiness,metrics:{ofertas_sem_preco:2,ofertas_preco_zero_revisao:1}},"a",2026),3);
  assert.equal(operationalTuitionPendingCount(readiness,"b",2026),null);
  assert.equal(operationalTuitionPendingCount(readiness,"a",2025),null);
  assert.equal(operationalTuitionPendingCount(readiness,"a",null),null);
  assert.equal(operationalTuitionPendingCount({...readiness,metrics:{ofertas_sem_preco:0}},"a",2026),null);
  assert.equal(operationalTuitionPendingCount({...readiness,ok:false},"a",2026),null);
  assert.equal(operationalTuitionPendingCount({...readiness,metrics:{ofertas_sem_preco:-1,ofertas_preco_zero_revisao:0}},"a",2026),null);
});

test("fee configuration stays separate from tuition and rejects an incomplete or cross-school projection",()=>{
  const facts={offers:11,matricula_zero:11,confirmacao_zero:0,confirmacao_sem_valor_proprio:11,servico_rematricula:{valor_base:0}};
  const r={ok:true,escola_id:"a",ano_letivo:2026,metrics:{ofertas_sem_preco:0,ofertas_preco_zero_revisao:0},fee_configuration:facts};
  assert.equal(operationalTuitionPendingCount(r,"a",2026),0);
  assert.deepEqual(operationalFeeConfiguration(r,"a",2026),facts);
  assert.equal(operationalFeeConfiguration(r,"b",2026),null);
  assert.equal(operationalFeeConfiguration(r,"a",2025),null);
  assert.equal(operationalFeeConfiguration({...r,fee_configuration:{...facts,confirmacao_zero:1}},"a",2026),null);
  assert.equal(operationalFeeConfiguration({...r,fee_configuration:undefined},"a",2026),null);
});

test("fee review uses the existing service fallback without classifying zero enrollment as missing tuition",()=>{
  const facts={offers:11,matricula_zero:11,confirmacao_zero:0,confirmacao_sem_valor_proprio:11,servico_rematricula:{valor_base:0}};
  assert.deepEqual(feeConfigurationReviews(facts).map(x=>x.code),["matricula-zero","rematricula-catalogo"]);
  assert.deepEqual(feeConfigurationReviews({...facts,servico_rematricula:{valor_base:5000}}).map(x=>x.code),["matricula-zero"]);
  assert.deepEqual(feeConfigurationReviews({...facts,matricula_zero:0,confirmacao_zero:1,confirmacao_sem_valor_proprio:10,servico_rematricula:{valor_base:5000}}).map(x=>x.code),["rematricula-zero"]);
  assert.deepEqual(feeConfigurationReviews(null),[]);
});


test("conversational fallback never replaces precise canonical room or financial-start details",async()=>{
 const {schoolFacingBlocker}=await import("../../src/lib/setupStateContract");
 for (const [code,detail] of [["FINANCE_START_PENDING","23 matrículas aguardam confirmação"],["ACADEMIC_ROOMS_REVIEW","27 turmas sem sala fixa"]]) {
   assert.equal(schoolFacingBlocker({code,detail}).detail,detail);
   assert.ok(schoolFacingBlocker({code}).detail?.length);
 }
});
