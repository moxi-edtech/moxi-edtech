import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");
test("both legacy invites use the existing student registrar",()=>{
 const staff=read("../../src/app/api/escolas/[id]/usuarios/invite/route.ts");
 const student=read("../../src/app/api/escolas/[id]/alunos/invite/route.ts");
 assert.match(staff,/if \(papel === 'aluno'\) \{\s*return registerStudent/);
 assert.match(student,/request_liberar_acesso/);
 assert.doesNotMatch(student,/updateUserById|upsert\(|inviteUserByEmail/);
});
test("worker prepares notification without consuming a temporary credential",()=>{
 const source=read("../../src/app/api/jobs/outbox/route.ts");
 const provision=source.slice(source.indexOf("async function provisionStudent("),source.indexOf("// Operational receipts"));
 assert.match(provision,/prepareStudentAccess/);
 assert.match(provision,/escolaId !== event.escola_id/);
 assert.doesNotMatch(provision,/listUsers|createUser|\.upsert\(/);
});
test("student activation only adopts trusted markers and scoped resets",()=>{
 const source=read("../../src/lib/student-integrity/provision-access.ts");
 assert.match(source,/student_access_identity_v1/);
 assert.match(source,/student_access_aluno_id:alunoId/);
 assert.match(source,/identity\.user_id!==expectedUserId/);
 assert.doesNotMatch(source,/listUsers|findUserByEmail/);
 const job=read("../../src/app/api/jobs/auth-admin/route.ts");
 const activation=job.slice(job.indexOf('case "activateStudentAccess"'),job.indexOf('case "seedSuperAdmin"'));
 assert.match(activation,/assertStudentAccessOperator/);
 assert.match(activation,/provisionStudentAccess\(admin,escolaId,alunoId,resetExistingPassword===true\)/);
 assert.doesNotMatch(activation,/\.upsert\(|listUsers/);
});

test("staff print and reset use direct server-only student provisioning without a public self-fetch",()=>{
 const route=read("../../src/app/api/secretaria/alunos/liberar-acesso/route.ts");
 const reset=read("../../src/app/api/secretaria/alunos/[id]/reset-senha/route.ts");
 const helper=read("../../src/lib/student-integrity/operator-access.ts");
 assert.match(route,/request_liberar_acesso/);
 assert.match(route,/provisionStudentAccessForOperator\(s, user.id, escolaId, row.aluno_id, false\)/);
 assert.match(reset,/provisionStudentAccessForOperator\(s,user.id,alunoEscolaId,alunoId,true,userId\)/);
 for(const source of [route,reset,helper]) assert.doesNotMatch(source,/callAuthAdminJob|fetch\(/);
 assert.match(helper,/import "server-only"/);
 assert.match(helper,/session.rpc\("klasse_auth_session_live"\)/);
 assert.match(helper,/live !== true/);
 assert.match(helper,/await assertStudentAccessOperator\(admin, actorId, escolaId\)/);
 assert.match(helper,/provisionStudentAccess\(admin, escolaId, alunoId, resetExistingPassword, expectedUserId\)/);
 assert.match(helper,/member.data\?\.tenant_type!==\"k12\"/);
 assert.match(helper,/profile.data.deleted_at/);
 assert.match(helper,/"admin_financeiro"/);
 assert.match(route,/canal === "print" \? "Aluno indisponível/);
 const ui=read("../../src/components/secretaria/AcessoPortalManager.tsx");
 assert.match(ui,/selectedChannel === "print" \? "Não foi possível preparar todas as credenciais/);
});
