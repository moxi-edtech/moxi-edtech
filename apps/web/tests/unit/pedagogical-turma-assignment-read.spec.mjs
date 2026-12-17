import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const read=(path)=>readFileSync(new URL('../../../../'+path,import.meta.url),'utf8');
test('assignment modal uses a dedicated scoped read, not the student report',()=>{
 const modal=read('apps/web/src/components/secretaria/TurmaAtribuirProfessoresModal.tsx');
 const route=read('apps/web/src/app/api/secretaria/turmas/[id]/disciplinas/route.ts');
 assert.match(modal,/view=atribuicoes/);
 assert.match(modal,/loading \|\| loadError \?/);
 const scoped=route.slice(route.indexOf('const assignmentView'),route.indexOf('const authz ='));
 assert.match(scoped,/hasPedagogicalCapabilities\(supabase, escolaId, \['classes.read','teachers.read','teachers.assign'\], user.id\)/);
 assert.match(scoped,/rpc\('klasse_pedagogical_turma_assignment_read_v1', \{p_school: escolaId, p_turma: turmaId\}\)/);
 assert.doesNotMatch(scoped,/aluno_id|pauta|service_role/);
 const sql=read('supabase/ops/candidates/pedagogical_turma_assignment_read_v1.sql');
 assert.match(sql,/pedagogical_assignment_allowed\(p_school,p_turma,v_year\) IS DISTINCT FROM true/);
 assert.match(sql,/cc.ano_letivo_id=v_year AND cc.status='published'/);
 assert.match(sql,/IF v_conflicts THEN RAISE EXCEPTION 'ASSIGNMENT_CONFLICTING_LINKS'/);
});
