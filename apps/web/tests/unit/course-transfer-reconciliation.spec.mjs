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

test("institutional history reader includes only already authorised cross-course archive rows",()=>{
  const candidate=readFileSync(new URL("supabase/ops/candidates/pedagogical_course_history_read_v1.sql",root),"utf8");
  assert.match(candidate,/COURSE_HISTORY_CONTRACT_CHANGED/);
  assert.match(candidate,/klasse_private\.class_organization_allowed\(p_school\)/);
  assert.match(candidate,/cc_security\.allowed_aluno\(p_school,p_student\)/);
  assert.match(candidate,/s\.curso_id=d\.curso_id AND s\.classe_id=d\.classe_id/);
  assert.match(candidate,/s\.curso_id<>d\.curso_id AND s\.classe_num IS NOT NULL AND s\.classe_num=d\.classe_num\s+AND internal\.course_transfer_actor_v1\(p_school\)/);
  assert.match(candidate,/cc_security\.allowed_turma\(p_school,s\.id,m\.ano_letivo\) AND cc_security\.allowed_turma\(p_school,d\.id,m\.ano_letivo\)/);
  assert.match(candidate,/LIMIT 51/);
  assert.doesNotMatch(candidate,/GRANT |REVOKE |ALTER (?:TABLE|POLICY)|UPDATE public\.|INSERT INTO public\.|DELETE FROM public\./);
});

test("cross-course preview accounts for additional live dependencies and complete curricular links",()=>{
 const guard=readFileSync(new URL("supabase/ops/candidates/pedagogical_course_dependency_guard_v1.sql",root),"utf8");
 assert.match(guard,/COURSE_DEPENDENCY_CONTRACT_CHANGED/);
 for(const table of ["matriculas_cursos","exame_sessoes","raa_eja_avaliacoes_oficiais","raa_eja_frequencias_oficiais","atividade_entregas","assessment_decisions","academic_transition_cohort_members","matricula_desistencia_sinalizacoes","intervencoes_pedagogicas","candidaturas","fechamento_academico_jobs","import_financeiro_pendencias","servico_pedidos","documentos_emitidos"]) assert.match(guard,new RegExp("public\\."+table));
 assert.match(guard,/obrigatoria AND cm\.grupo_opcao_turma IS NULL/);
 assert.match(guard,/GROUP BY td\.turma_id,td\.curso_matriz_id HAVING count\(\*\)>1/);
 assert.match(guard,/blockers',to_jsonb\(blockers\),'fees'/);
 assert.match(guard,/status NOT IN\('matriculado','arquivada','rejeitada'\)/);
 assert.match(guard,/e\.revoked_at IS NULL/);
 assert.doesNotMatch(guard,/GRANT |REVOKE |ALTER (?:TABLE|POLICY)|UPDATE public\.|INSERT INTO public\.|DELETE FROM public\./);
});


test("empty grade history is valid and protected financial obligations stop at preview",()=>{
 const guard=readFileSync(new URL("supabase/ops/candidates/pedagogical_course_dependency_guard_v1.sql",root),"utf8");
 assert.match(guard,/IF jsonb_array_length\(grades\)<>expected\s+THEN/);
 assert.doesNotMatch(guard,/expected=0/);
 for(const reference of ["financeiro_pagamento_alocacoes","financeiro_cobrancas","pagamento_intents","mensalidade_transfer_holds"]) assert.match(guard,new RegExp(reference));
 assert.match(guard,/historico_financeiro_protegido/);
 assert.match(route,/historico_financeiro_protegido:/);
 assert.match(transferForm,/!impacto\?\.course_reconciliation && \(impacto\?\.requer_conciliacao_academica \|\| academicConflict\)/);
 assert.match(transferForm,/course \? formatTurmaNomeHumano\(turma\)/);
});
