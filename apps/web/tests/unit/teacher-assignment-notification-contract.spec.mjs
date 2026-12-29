import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
test('assignment notification uses one scoped RPC; no service role fallback',()=>{
  const dispatcher=read('../../src/lib/notificacoes/dispatchProfessorNotificacao.ts');
  const path=dispatcher.slice(dispatcher.indexOf('if (key === "TURMA_ATRIBUIDA")'),dispatcher.indexOf('const payload = buildProfessorNotificacao'));
  assert.match(path,/notify_teacher_assignment_v1/);
  assert.match(path,/assignmentTurmaIds/);
  assert.doesNotMatch(path,/\.insert\(|supabaseServerRole|service_role/);
  assert.match(path,/signalCommittedPushNotifications/);
  for (const file of ['../../src/lib/professores/atribuir-professor.server.ts','../../src/app/api/escolas/[id]/professores/trocar-atribuicao/route.ts','../../src/app/api/escolas/[id]/professores/atribuicoes-em-massa/route.ts']) {
    assert.match(read(file),/assignmentTurmaIds:/);
  }
  const sql=read('../../../../supabase/ops/patches/teacher_assignment_notification_contract.sql');
  assert.match(sql,/auth\.uid\(\)/);
  assert.match(sql,/current_tenant_escola_id\(\)/);
  assert.match(sql,/get_users_by_role/);
  assert.match(sql,/pedagogical_assignment_allowed/);
  assert.match(sql,/pr\.profile_id=p_recipient/);
  assert.match(sql,/v_count<>cardinality\(p_turmas\)/);
  assert.match(sql,/pg_advisory_xact_lock/);
  assert.match(sql,/INSERT INTO public\.eventos[\s\S]*INSERT INTO public\.notificacoes/);
  assert.match(sql,/REVOKE ALL[\s\S]*FROM PUBLIC,anon,service_role/);
  assert.doesNotMatch(sql,/CREATE POLICY|ALTER POLICY|DISABLE ROW LEVEL SECURITY/);
});
