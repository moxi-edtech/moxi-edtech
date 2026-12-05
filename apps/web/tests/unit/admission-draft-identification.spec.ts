import assert from "node:assert/strict";
import { test } from "node:test";
import { createDraftIdentificacao, restoreLocalDraftIdentificacao, toLocalDraftIdentificacao } from "../../src/lib/admission/draft-identification";
import { studentRecordFields } from "../../src/lib/student-records/contract";
import { intakeContextKeys } from "../../src/lib/student-records/intake-context";

test("new and reset drafts share complete, independent defaults", () => {
  const fresh = createDraftIdentificacao();
  const reset = createDraftIdentificacao();
  assert.deepEqual(fresh, reset);
  assert.deepEqual(Object.keys(fresh.studentRecord), [...studentRecordFields]);
  assert.deepEqual(Object.keys(fresh.intakeContext), [...intakeContextKeys]);
  assert.ok(Object.values(fresh.studentRecord).every(value => value === ""));
  assert.ok(Object.values(fresh.intakeContext).every(value => value === ""));
  fresh.studentRecord.encarregado_profissao = "Docente";
  fresh.intakeContext.escola_proveniencia = "Escola A";
  assert.equal(reset.studentRecord.encarregado_profissao, "");
  assert.equal(reset.intakeContext.escola_proveniencia, "");
});
test("legacy and null candidate data hydrate without losing document fallback", () => {
  const legacy = createDraftIdentificacao({ nome_candidato: "Aluno", dados_candidato: { bi_numero: "BI123" } });
  assert.equal(legacy.tipo_documento, "BI");
  assert.equal(legacy.numero_documento, "BI123");
  assert.equal(legacy.nome_candidato, "Aluno");
  assert.deepEqual(legacy.studentRecord, createDraftIdentificacao().studentRecord);
  assert.deepEqual(createDraftIdentificacao({ dados_candidato: null }), createDraftIdentificacao());
});
test("server draft metadata survives local recovery but is excluded from the cache", () => {
  const server = createDraftIdentificacao({
    dados_candidato: {
      campos_extras: { student_record_v1: { encarregado_profissao: "Docente" } },
      intake_context_v1: { escola_proveniencia: "Escola A" },
    },
  });
  const cache = toLocalDraftIdentificacao(server);
  assert.equal(Object.hasOwn(cache, "studentRecord"), false);
  assert.equal(Object.hasOwn(cache, "intakeContext"), false);
  const legacyCache = { nome_candidato: "Rascunho", studentRecord: { encarregado_profissao: "Antigo" }, intakeContext: { escola_proveniencia: "Antiga" } };
  const restored = restoreLocalDraftIdentificacao(server, legacyCache);
  assert.equal(restored.nome_candidato, "Rascunho");
  assert.equal(restored.studentRecord.encarregado_profissao, "Docente");
  assert.equal(restored.intakeContext.escola_proveniencia, "Escola A");
});
