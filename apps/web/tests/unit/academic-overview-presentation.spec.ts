import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { academicActivityLabel, academicActivityState, academicYearLabel } from "../../src/lib/operacoes-academicas/presentation";

test("academic activity translates the real closing and document states, never echoes an unknown value",()=>{
  for(const state of ["CLOSING_PERIOD","FINALIZING_ENROLLMENTS","GENERATING_HISTORY","OPENING_NEXT_PERIOD","PROCESSING","RUNNING"])assert.equal(academicActivityState(state).label,"Em curso");
  assert.equal(academicActivityState("PENDING_VALIDATION").label,"A aguardar");
  assert.equal(academicActivityState("DONE").label,"Concluído");
  assert.equal(academicActivityState("FAILED").label,"Por rever");
  assert.equal(academicActivityState("private_internal_code").label,"Estado por confirmar");
  assert.equal(academicActivityLabel("fechamento","fechar_trimestre"),"Fecho do trimestre");
  assert.equal(academicActivityLabel("documentos","secret_job_identifier"),"Emissão de documentos");
  assert.equal(academicYearLabel(2026),"2026/2027");
});
test("overview keeps canonical navigation and checks school access before queries; technical diagnostics stay outside school overview",()=>{
  const page=readFileSync(new URL("../../src/app/secretaria/(portal-secretaria)/operacoes-academicas/page.tsx",import.meta.url),"utf8");
  const card=readFileSync(new URL("../../src/components/secretaria/operacoes/NextYearFlowCard.tsx",import.meta.url),"utf8");
  assert.match(page,/auth\.user\?await resolveEscolaIdForUser/);
  assert.doesNotMatch(page,/resolveEscolaParam|job\.run_id\.slice|lastStepByRun|Exportar JSON|Receitas de reprocessamento/);
  assert.doesNotMatch(page,/buildCutoverHealthReport|CutoverResolveActions|verificacao/);
  assert.match(page,/!failedRead\?/);
  assert.match(card,/escolaId="\+encodeURIComponent\(escolaParam\)/);
  assert.match(card,/window_status==="AGENDADA"/);
  assert.match(card,/controller\.abort/);
});
