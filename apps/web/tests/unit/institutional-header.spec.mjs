import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { resolveInstitutionalHeader } = require("../../src/lib/documentos/institutionalHeader.ts");
const { findMunicipality, MUNICIPAL_CATALOG_COMPLETE } = require("../../src/lib/documentos/territorialMunicipalities.ts");

test("provincial headings preserve canonical spelling and articles", () => {
 for (const [province, expected] of [[" HUILA ","da Huíla"],["Huambo","do Huambo"],["Benguela","de Benguela"]]) {
  assert.deepEqual(resolveInstitutionalHeader({schoolName:"Escola",province,authority:"provincial"}), {
   ok:true, lines:["República de Angola","Governo Provincial "+expected,"Gabinete Provincial da Educação","Escola"]
  });
 }
});
test("unknown geography and missing school fail explicitly", () => {
 assert.deepEqual(resolveInstitutionalHeader({schoolName:"Escola",province:"",authority:"provincial"}),{ok:false,reason:"PROVINCE_UNKNOWN"});
 assert.deepEqual(resolveInstitutionalHeader({schoolName:" ",authority:"institutional"}),{ok:false,reason:"SCHOOL_REQUIRED"});
});
test("municipal catalogue is partial and cannot authorize official headings", () => {
 assert.equal(MUNICIPAL_CATALOG_COMPLETE,false);
 assert.equal(findMunicipality("Luanda","Cazenga")?.municipality,"Cazenga");
 assert.equal(findMunicipality("Benguela","Cazenga"),null);
 assert.deepEqual(resolveInstitutionalHeader({schoolName:"Escola",province:"Luanda",municipality:"Cazenga",authority:"municipal"}),{ok:false,reason:"MUNICIPALITY_UNVERIFIED"});
});
test("institutional and ministerial modes do not invent local authority", () => {
 assert.deepEqual(resolveInstitutionalHeader({schoolName:"Escola",authority:"institutional"}),{ok:true,lines:["Escola"]});
 assert.deepEqual(resolveInstitutionalHeader({schoolName:"Escola",authority:"ministerial"}),{ok:true,lines:["República de Angola","Ministério da Educação","Escola"]});
});
