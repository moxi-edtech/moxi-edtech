import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=(path)=>readFileSync(new URL(path,import.meta.url),'utf8');
test('institutional grade consultation selects the scoped reader, never raw empty fallback',()=>{
 const route=src('../../src/app/api/secretaria/turmas/[id]/pauta-grid/route.ts');
 const ui=src('../../src/components/layout/operacoes/GradeProgressCard.tsx');
 assert.match(route,/const scopedConsulta = parsed\.data\.consulta === '1'/);
 assert.match(route,/scopedConsulta && \(!gradesRead\.allowed/);
 assert.match(route,/rpc\('school_grade_pauta_read_v1',/);
 assert.match(route,/!scopedConsulta && matriculaIds\.length > 0/);
 assert.match(route,/data\.turma_disciplina_id !== turmaDisciplina\.id/);
 assert.match(route,/data\.ano_letivo_id !== academicContext\.anoLetivoId/);
 assert.match(route,/data\.trimestre !== parsed\.data\.trimestre/);
 assert.match(route,/data\.roster_state !== \(data\.matriculas\.length \? 'ready' : 'sem_alunos'\)/);
 assert.match(ui,/consulta:"1"/);
 assert.match(ui,/!data\.items\.length&&pauta\.estado!=="sem_alunos"/);
});
test('scoped reader has role, actor and curriculum boundaries, not a raw RLS relaxation',()=>{
 const sql=src('../../../../supabase/ops/candidates/school_grade_pauta_read_v1.sql');
 assert.match(sql,/SECURITY DEFINER SET search_path=''/);
 for(const marker of ['auth.uid()','klasse_auth_session_live','current_tenant_escola_id','grades.read','cc_security.allowed_turma','cc_security.allowed_aluno','internal.matricula_curricular_eligible_v1','SCHOOL_GRADE_PAUTA_SCOPE_INCOMPLETE','pupil_count>200','av.turma_disciplina_id=p_offering','pe.id=period_id','REVOKE ALL','FROM PUBLIC,anon,service_role'])assert.ok(sql.includes(marker),marker);
 assert.doesNotMatch(sql,/ALTER POLICY|DROP POLICY|DISABLE ROW LEVEL SECURITY/);
});
