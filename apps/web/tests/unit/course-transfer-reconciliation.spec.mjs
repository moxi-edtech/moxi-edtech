import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
const root=new URL("../../../../",import.meta.url);
const route=readFileSync(new URL("apps/web/src/app/api/secretaria/matriculas/[matriculaId]/rectify-class/route.ts",root),"utf8");
const ui=readFileSync(new URL("apps/web/src/components/secretaria/BalcaoEnrollmentCorrection.tsx",root),"utf8");
const sql=readFileSync(new URL("supabase/ops/candidates/course_transfer_equivalence_write_v1.sql",root),"utf8");
test("course preview and write are distinct authenticated RPC calls",()=>{
  assert.match(route,/resolveEscolaIdForUser\(supabase,user\.id\)/);
  assert.match(route,/requireRoleInSchool\(\{supabase,escolaId,roles:courseRoles\}\)/);
  assert.match(route,/rpc\("preview_course_transfer_v1"/);
  assert.match(route,/rpc\("reconcile_course_transfer_v1"/);
  assert.match(route,/if\(!parsed\.data\.confirmar_historico\)return/);
  assert.doesNotMatch(route,/SERVICE_ROLE|supabaseAdmin/);
});
test("ordinary correction and academic evidence guard remain in place",()=>{
  assert.match(route,/if\(!impact\.allow\)return/);
  assert.match(route,/rpc\("retificar_classe_matricula"/);
  assert.match(route,/turma_transfer_academic_evidence_v1/);
});
test("UI asks for reviewed transfer only for same-level other course and carries revision",()=>{
  assert.match(ui,/from\.curso_id!==to\.curso_id/);
  assert.match(ui,/from\.classe_num===to\.classe_num/);
  assert.match(ui,/course_transfer_revision:impact\.course_reconciliation\.revision/);
  assert.match(ui,/!impact\.requer_confirmacao_historico \|\| confirmHistory/);
});
test("Director-Geral revalidation is only in a current scoped archive",()=>{
  assert.match(sql,/course_transfer_revalidation_allowed_v1/);
  assert.match(sql,/r\.actor_id=p_actor AND r\.result IS NULL/);
  assert.match(sql,/c->>'turma_disciplina_id'=p_td::text AND c->>'periodo_letivo_id'=p_period::text/);
  assert.match(sql,/PAUTA_CONCLUSION_CONTRACT_DRIFT/);
  assert.doesNotMatch(sql,/DISABLE TRIGGER|session_replication_role/);
});

const transferForm=readFileSync(new URL("apps/web/src/components/secretaria/TransferForm.tsx",root),"utf8");
test("student ficha modal uses the same verified revision and disables stale confirmation",()=>{
  assert.match(transferForm,/targetUrl\+"&reconcile_course=1"/);
  assert.match(transferForm,/plan\.course_reconciliation\?\.session_id===anoLetivoId/);
  assert.match(transferForm,/course_transfer_revision:impacto\.course_reconciliation\.revision/);
  assert.match(transferForm,/impacto\.requer_confirmacao_historico && !confirmarHistorico/);
});
