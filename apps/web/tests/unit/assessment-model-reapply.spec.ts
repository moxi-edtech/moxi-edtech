import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ASSESSMENT_MODEL_MOMENTS,
  assessmentReapplyImpact,
  parseAssessmentReapplyPreview,
} from "../../src/lib/academico/assessment-model-reapply";

test("the four assessment moments are distinct and reapplication is unavailable", () => {
  assert.deepEqual(
    ASSESSMENT_MODEL_MOMENTS.map((momento) => momento.id),
    ["configurar", "seleccionar", "publicar", "reaplicar"],
  );
  const byId = new Map(ASSESSMENT_MODEL_MOMENTS.map((momento) => [momento.id, momento]));
  assert.equal(byId.get("configurar")?.estado, "disponivel");
  assert.equal(byId.get("seleccionar")?.estado, "disponivel");
  assert.equal(byId.get("publicar")?.estado, "indisponivel");
  assert.equal(byId.get("reaplicar")?.estado, "indisponivel");
  assert.match(byId.get("reaplicar")?.nota ?? "", /impacto real/);
  for (const momento of ASSESSMENT_MODEL_MOMENTS) {
    assert.doesNotMatch(`${momento.titulo} ${momento.descricao} ${momento.nota}`, /ofertas/i);
  }
});

test("reapply preview adapter accepts only a complete server preview for the model", () => {
  const preview = parseAssessmentReapplyPreview({
    ok: true,
    preview: {
      modelo_avaliacao_id: "modelo-1",
      digest: "0123456789abcdef0123456789abcdef",
      turmas: 12,
      disciplinas: 30,
      notas: 450,
      documentos: 3,
      preservadas: 2,
    },
  }, "modelo-1");
  assert.equal(preview?.turmas, 12);
  assert.match(assessmentReapplyImpact(preview!), /12 turma\(s\) e 30 disciplina\(s\)/);
  assert.match(assessmentReapplyImpact(preview!), /450 nota\(s\) recalculadas/);
  assert.match(assessmentReapplyImpact(preview!), /preservadas sem alteração/);
});

test("partial, mismatched or invented preview impact is refused, never completed locally", () => {
  const base = {
    modelo_avaliacao_id: "modelo-1",
    digest: "0123456789abcdef0123456789abcdef",
    turmas: 12,
    disciplinas: 30,
    notas: 450,
    documentos: 3,
    preservadas: 2,
  };
  assert.equal(parseAssessmentReapplyPreview(null, "modelo-1"), null);
  assert.equal(parseAssessmentReapplyPreview({ ok: false, preview: base }, "modelo-1"), null);
  assert.equal(parseAssessmentReapplyPreview({ ok: true, preview: { ...base, modelo_avaliacao_id: "outro" } }, "modelo-1"), null);
  assert.equal(parseAssessmentReapplyPreview({ ok: true, preview: { ...base, digest: "curto" } }, "modelo-1"), null);
  assert.equal(parseAssessmentReapplyPreview({ ok: true, preview: { ...base, notas: undefined } }, "modelo-1"), null);
  assert.equal(parseAssessmentReapplyPreview({ ok: true, preview: { ...base, turmas: -1 } }, "modelo-1"), null);
  assert.equal(parseAssessmentReapplyPreview({ ok: true, preview: { ...base, documentos: 1.5 } }, "modelo-1"), null);
});
