import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeRelatedLeads, phoneKey, phonePattern, readLeadRequest } from "../../src/lib/crm/lead-request";

test("Google click and qualification are shown; unknown or absent values stay unknown", () => {
  const full = readLeadRequest({ origem: "demonstracao", created_at: "2026-12-28T10:00:00Z", metadata_json: { utm: { gclid: "x", gad_campaignid: "7" }, perfil: { segmento: "privada", provincia: "Luanda", alunos_faixa: "601 a 1500" } } });
  assert.equal(full?.canal, "Google Ads");
  assert.equal(full?.campanha, "7");
  assert.equal(full?.segmento_label, "Privada");
  assert.equal(full?.cargo, null);
  const old = readLeadRequest({ origem: "demonstracao", metadata_json: { utm: {} } });
  assert.equal(old?.canal, null);
  assert.equal(old?.segmento, null);
  assert.equal(readLeadRequest({ metadata_json: { perfil: { segmento: "toString" } } })?.segmento, null);
  assert.equal(readLeadRequest(undefined), null);
});
test("repeated contacts match across phone formats and are listed once", () => {
  assert.equal(phoneKey("+244 900 000 001"), phoneKey("900000001"));
  assert.equal(phoneKey("123"), null);
  const like = new RegExp("^" + phonePattern("900000001").replaceAll("%", ".*") + "$");
  for (const stored of ["+244 900 000 001", "900-000-001", "244900000001"]) assert.match(stored, like);
  assert.doesNotMatch("+244 900 000 002", like);
  const row = { id: "a", nome_escola: "QA", created_at: "2026-12-27", archived_at: null };
  assert.equal(mergeRelatedLeads([row], [row]).length, 1);
});
