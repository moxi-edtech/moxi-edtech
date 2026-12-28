import assert from "node:assert/strict";
import { test } from "node:test";
import { originText, parseLeadFilters, PROVINCE_NAMES, qualificationText } from "../../src/lib/crm/lead-filters";
import { PROVINCES } from "../../../landing/app/lib/lead-profile";

test("filters accept known values and refuse the rest instead of ignoring them", () => {
  assert.deepEqual(parseLeadFilters(new URLSearchParams("page=1&segmento=privada&provincia=Luanda&origem=google_ads&campanha=77")), { segmento: "privada", provincia: "Luanda", origem: "google_ads", campanha: "77" });
  assert.deepEqual(parseLeadFilters(new URLSearchParams("segmento=")), {});
  for (const bad of ["segmento=toString", "provincia=X", "origem=1", "campanha=" + "a".repeat(257)]) assert.equal(parseLeadFilters(new URLSearchParams(bad)), null, bad);
});
test("form provinces are exactly the ones the CRM can filter", () => assert.deepEqual([...PROVINCES].sort(), [...PROVINCE_NAMES].sort()));
test("manual leads without qualification add no empty text", () => {
  assert.equal(qualificationText({}) + originText({}), "");
  assert.equal(qualificationText({ segmento: "privada", provincia: "Luanda", alunos_faixa: "601 a 1500" }), "Privada · Luanda · 601 a 1500 alunos");
  assert.equal(originText({ origem_canal: "google_ads", origem_campanha: "77" }), "Google Ads · 77");
});
