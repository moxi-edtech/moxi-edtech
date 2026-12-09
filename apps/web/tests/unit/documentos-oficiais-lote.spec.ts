import test from "node:test";
import assert from "node:assert/strict";

import { classifyBatchFailure, resolveDocumentoTipoForLote } from "../../src/inngest/functions/pautas-lote";

test("resolveDocumentoTipoForLote cobre os fluxos consolidados suportados", () => {
  assert.equal(resolveDocumentoTipoForLote("lista_nominal"), "lista_nominal");
  assert.equal(resolveDocumentoTipoForLote("trimestral"), "pauta_trimestral");
  assert.equal(resolveDocumentoTipoForLote("anual"), "pauta_anual");
});

test("classifyBatchFailure reconhece códigos PostgREST sem expor detalhes", () => {
  assert.deepEqual(classifyBatchFailure({ message: "DOCUMENT_BATCH_ACTOR_REVOKED", code: "42501", details: "dados privados" }), { code: "DOCUMENT_BATCH_ACTOR_REVOKED", isDomainError: true });
  assert.deepEqual(classifyBatchFailure({ message: "dados privados", code: "42501" }), { code: "42501", isDomainError: false });
  assert.deepEqual(classifyBatchFailure(new Error("DOCUMENT_BATCH_CUTOVER_REQUIRED")), { code: "DOCUMENT_BATCH_CUTOVER_REQUIRED", isDomainError: true });
  assert.deepEqual(classifyBatchFailure(new Error("DOCUMENT_BATCH_SCOPE nome privado")), { code: "UNCLASSIFIED", isDomainError: false });
  assert.deepEqual(classifyBatchFailure(null), { code: "UNCLASSIFIED", isDomainError: false });
});
