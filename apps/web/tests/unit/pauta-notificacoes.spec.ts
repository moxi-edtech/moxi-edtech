import assert from "node:assert/strict";
import test from "node:test";
import { pautaDisponivelFinding } from "../../src/lib/assist/pauta-disponivel";

test("Assist: subject receipts are advisory, not proof of a generated document", () => {
  const f = pautaDisponivelFinding({ trimestre: 1, pautasConcluidas: 5, downloadUrl: "/docs" });
  assert.equal(f?.advisory, true);
  assert.equal(f?.fix_cta?.label, "Consultar documentos");
  assert.equal(f?.fix_cta?.href, "/docs");
  assert.match(f?.detail ?? "", /5 pautas de disciplina concluídas/);
  assert.doesNotMatch(f?.detail ?? "", /baixad|download/);
  assert.equal(pautaDisponivelFinding({ trimestre: 1, pautasConcluidas: 0, downloadUrl: "/docs" }), null);
  assert.equal(pautaDisponivelFinding({ trimestre: 1, pautasConcluidas: -1, downloadUrl: "/docs" }), null);
});
