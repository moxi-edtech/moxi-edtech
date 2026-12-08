import assert from "node:assert/strict";
import test from "node:test";
import {
  groupSetupBlockersByArea,
  isSchoolOperational,
  mergeSetupBlockers,
  operationalAreaStates,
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
