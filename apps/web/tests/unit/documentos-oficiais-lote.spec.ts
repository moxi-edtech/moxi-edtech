import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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

test("reprint reuses published item, exact school/period/path and no writer", () => {
  const route = readFileSync(new URL("../../src/app/api/secretaria/documentos-oficiais/lote/[id]/download/route.ts", import.meta.url), "utf8");
  const print = route.slice(route.indexOf("const turmaParam"), route.indexOf("if (!job.zip_path"));
  assert.match(print, /job.status !== "SUCCESS"/);
  assert.match(print, /job.cancel_requested_at/);
  assert.match(print, /\.eq\("escola_id", escolaId\)/);
  assert.match(print, /\.eq\("periodo_letivo_id", job.periodo_letivo_id\)/);
  assert.match(print, /\.eq\("pdf_path", item.pdf_path\)/);
  assert.match(print, /\.download\(official\.pdf_path\)\.asStream\(\)/);
  assert.doesNotMatch(print, /createSignedUrl|NextResponse\.redirect/);
  assert.doesNotMatch(print, /\.insert\(|\.update\(|\.rpc\(|\.upload\(/);
  const ui = readFileSync(new URL("../../src/components/secretaria/DocumentosOficiaisBatchClient.tsx", import.meta.url), "utf8");
  assert.match(ui, /Imprimir pautas/);
  assert.match(ui, /job.itens/);
  assert.match(ui, /ano_letivo_id: academicYearId/);
});
