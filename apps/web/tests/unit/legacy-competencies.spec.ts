import assert from "node:assert/strict";
import test from "node:test";
import { deriveLegacyCompetencies } from "../../src/lib/financeiro/legacy-competencies";

const calendar = {id:"session",data_inicio:"2026-09-01",data_fim:"2027-08-31"};
const imported = {session_id:"session",import_id:"import",data_inicio_financeiro:"2026-12-01"};

test("previous competencies are display-only and exclude real obligations", () => {
  assert.deepEqual(deriveLegacyCompetencies([imported],[calendar],[]),["2026-09","2026-10","2026-11"]);
  assert.deepEqual(deriveLegacyCompetencies([imported],[calendar],[{ano_referencia:2026,mes_referencia:10}]),["2026-09","2026-11"]);
});
test("calendar spans two years without duplicating competencies", () => {
  const later = {...imported,data_inicio_financeiro:"2027-02-01"};
  assert.deepEqual(deriveLegacyCompetencies([later,later],[calendar],[],2027,2027),["2027-01"]);
  assert.deepEqual(deriveLegacyCompetencies([later],[calendar],[],2026,2026),["2026-09","2026-10","2026-11","2026-12"]);
});
test("normal enrollment, invalid dates and missing calendar do not invent legacy months", () => {
  assert.deepEqual(deriveLegacyCompetencies([{...imported,import_id:null},{...imported,data_inicio_financeiro:null},{...imported,data_inicio_financeiro:"2028-01-01"},{...imported,session_id:"missing"}],[calendar],[]),[]);
  assert.deepEqual(deriveLegacyCompetencies([{...imported,data_inicio_financeiro:"2026-09-01"}],[calendar],[]),[]);
});
