import { test } from "node:test";
import assert from "node:assert/strict";
import { commercialStages, commercialStatusLabel } from "../../src/lib/crm/commercial-labels";

test("etapas comerciais usam português sem alterar os valores persistidos", () => {
  assert.deepEqual(Object.keys(commercialStages), ["prospeccao", "contacto", "apresentacao", "negociacao", "ganho", "perdido"]);
  assert.equal(commercialStatusLabel("prospeccao"), "A contactar");
  assert.equal(commercialStatusLabel("ganho"), "Adesão confirmada");
  assert.equal(commercialStatusLabel("perdido"), "Não avançou");
});

test("estados conhecidos são traduzidos e valores técnicos desconhecidos não aparecem", () => {
  assert.equal(commercialStatusLabel("em_configuracao"), "Em preparação");
  assert.equal(commercialStatusLabel("paid"), "Paga");
  assert.equal(commercialStatusLabel("medio"), "Médio");
  for (const value of [null, undefined, "internal_error", "__proto__", "constructor"]) {
    assert.equal(commercialStatusLabel(value), "Por definir");
  }
});
