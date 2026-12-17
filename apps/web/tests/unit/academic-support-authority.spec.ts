import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { schoolCutoverReadiness } from "../../src/lib/operacoes-academicas/school-readiness";
import type { CutoverHealthReport } from "../../src/lib/operacoes-academicas/cutover-health";
const source=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
test("school readiness never discloses raw diagnostics and fails closed",()=>{
 const report={escola_id:"school",active_year:{id:"year",ano:2026,ativo:true},previous_year:null,can_cutover:false,technical_errors:["SELECT secret_table: denied"],blockers:["Falha técnica: secret_table","2 turma(s) sem session_id."],metrics:{turmas_session_id_null:2,matriculas_session_id_null:0}} as unknown as CutoverHealthReport;
 const projection=schoolCutoverReadiness(report);
 assert.equal(projection.preparation_blocked,true);
 assert.equal(projection.can_cutover,false);
 assert.ok(projection.issues.some(i=>i.kind==="support"));
 assert.doesNotMatch(JSON.stringify(projection),/secret_table|session_id|technical_errors|metrics/);
});
test("technical repair has a single Super Admin API, explicit scope and no service-role client",()=>{
 const api=source("app/api/super-admin/health/academic-integrity/route.ts");
 assert.match(api,/requireSuperAdminRoute/);
 assert.match(api,/p_escola_id:v.escolaId/);
 assert.match(api,/p_ano_letivo_id:v.anoLetivoId/);
 assert.match(api,/p_reason:v.reason/);
 assert.doesNotMatch(api,/createServiceRoleClient|SUPABASE_SERVICE_ROLE_KEY/);
 for(const p of ["virada/fix-sessions","virada/remediate","export"]){
  const retired=source("app/api/secretaria/operacoes-academicas/"+p+"/route.ts");
  assert.match(retired,/requireSuperAdminRoute/);
  assert.match(retired,/status:410/);
  assert.doesNotMatch(retired,/\.rpc\(/);
 }
 const health=source("app/super-admin/health/page.tsx");
 assert.match(health,/<AcademicIntegrityPanel schools=/);
 const wizard=source("components/secretaria/virada-ano/ViradaWizard.tsx");
 assert.doesNotMatch(wizard,/virada\/fix-sessions|Vincular Automaticamente|Limpar Dados Órfãos/);
 assert.match(wizard,/!health \|\| health.preparation_blocked/);
});
