import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { resolveInstitutionalHeader } = require("../../src/lib/documentos/institutionalHeader.ts");
const { quarterlyInstitutionLines } = require("../../src/lib/provas/branding.ts");
const { findMunicipality, MUNICIPAL_CATALOG_COMPLETE, MUNICIPAL_DESIGNATIONS_CERTIFIED, MUNICIPALITY_COUNT } = require("../../src/lib/documentos/territorialMunicipalities.ts");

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
test("municipal catalogue is complete but designations cannot authorize official headings", () => {
 assert.equal(MUNICIPAL_CATALOG_COMPLETE,true);
 assert.equal(MUNICIPALITY_COUNT,326);
 assert.equal(MUNICIPAL_DESIGNATIONS_CERTIFIED,false);
 assert.equal(findMunicipality("Benguela","Lobito")?.code,"AOBLA1603");
 assert.equal(findMunicipality("Cuando","Mavinga")?.code,"AOCDO2103");
 assert.equal(findMunicipality("Cuanza Norte","Cazengo")?.code,"AOCNO0701");
 assert.equal(findMunicipality("Luanda","Cazenga")?.municipality,"Cazenga");
 assert.equal(findMunicipality("Benguela","Cazenga"),null);
 assert.deepEqual(resolveInstitutionalHeader({schoolName:"Escola",province:"Luanda",municipality:"Cazenga",authority:"municipal"}),{ok:false,reason:"MUNICIPALITY_UNVERIFIED"});
});
test("institutional and ministerial modes do not invent local authority", () => {
 assert.deepEqual(resolveInstitutionalHeader({schoolName:"Escola",authority:"institutional"}),{ok:true,lines:["Escola"]});
 assert.deepEqual(resolveInstitutionalHeader({schoolName:"Escola",authority:"ministerial"}),{ok:true,lines:["República de Angola","Ministério da Educação","Escola"]});
});

test("quarterly lines use validated geography only, never invented authority", () => {
 assert.deepEqual(quarterlyInstitutionLines({provincia:"Huíla",municipio:"Lubango"}),
  ["REPÚBLICA DE ANGOLA","GOVERNO PROVINCIAL DA HUÍLA","DIRECÇÃO DA EDUCAÇÃO"]);
 assert.deepEqual(quarterlyInstitutionLines({provincia:"Luanda",municipio:"Cazenga"}),
  ["REPÚBLICA DE ANGOLA","GOVERNO PROVINCIAL DE LUANDA","ADMINISTRAÇÃO MUNICIPAL DO CAZENGA","DIRECÇÃO DA EDUCAÇÃO"]);
 assert.deepEqual(quarterlyInstitutionLines({provincia:"Benguela",municipio:"Cazenga"}),
  ["REPÚBLICA DE ANGOLA","GOVERNO PROVINCIAL DE BENGUELA","DIRECÇÃO DA EDUCAÇÃO"]);
 assert.deepEqual(quarterlyInstitutionLines({provincia:"Nárnia",municipio:"Cazenga"}),
  ["REPÚBLICA DE ANGOLA","DIRECÇÃO DA EDUCAÇÃO"]);
 assert.deepEqual(quarterlyInstitutionLines(null),
  ["REPÚBLICA DE ANGOLA","DIRECÇÃO DA EDUCAÇÃO"]);
});
