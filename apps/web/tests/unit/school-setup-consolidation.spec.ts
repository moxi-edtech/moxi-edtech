import assert from "node:assert/strict";
import test from "node:test";
import { isSchoolOperational, mergeSetupBlockers, setupProgressFromBadges } from "../../src/lib/setupStateContract";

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
