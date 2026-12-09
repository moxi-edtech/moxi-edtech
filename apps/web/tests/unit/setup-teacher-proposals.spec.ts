import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(p:string)=>readFileSync(new URL("../../"+p,import.meta.url),"utf8");
test("teacher proposals use read-only preview and explicit canonical confirmation",()=>{
 const panel=read("src/components/professores/TeacherAssignmentProposals.tsx");
 const preview=read("src/app/api/escola/[id]/admin/setup/teacher-proposals/route.ts");
 const writer=read("src/app/api/secretaria/turmas/[id]/atribuir-professor/route.ts");
 assert.match(preview,/authorizeTeacherManage/);
 assert.match(preview,/school_teacher_proposals_v1/);
 assert.doesNotMatch(preview,/service_role|\.insert\(|\.update\(/);
 assert.match(panel,/replace_existing:false,proposal_year_id:yearId/);
 assert.match(panel,/Confirma a atribuição/);
 assert.match(writer,/body.proposal_year_id \? 'school_teacher_confirm_proposal_v1' : 'assign_professor_turma_disciplina_atomic'/);
 assert.match(panel,/restrições ou preferências de horário/);
 assert.match(preview,/PT409/);
 assert.match(writer,/PT409/);
});
