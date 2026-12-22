import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(path)=>readFileSync(new URL(path,import.meta.url),'utf8');
test('DG grade panel is available independently of dashboard summary errors and year loading',()=>{
 const source=read('../../src/components/layout/escola-admin/EscolaAdminDashboardContent.tsx');
 assert.match(source,/progress=\{<GradeProgressCard escolaId=\{escolaId\} portalBase="operacoes"\/>\}/);
 assert.doesNotMatch(source,/progress=\{academicYearId\s*&&\s*!error/);
});
test('independent panel still checks school and grades.read authority through authenticated endpoint',()=>{
 const panel=read('../../src/components/layout/operacoes/GradeProgressCard.tsx');
 const route=read('../../src/app/api/secretaria/notas/acompanhamento/route.ts');
 assert.match(panel,/data\.escolaId!==escolaId/);
 assert.match(route,/authorizePedagogicalOperation\(db,school,auth\.user\.id,"grades\.read",roles\)/);
 assert.match(route,/school_grade_progress_v1/);
 assert.doesNotMatch(route,/service_role/);
});
