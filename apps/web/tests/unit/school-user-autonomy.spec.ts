import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("teacher directory consumes all pages, including filtered short pages", () => {
  const api = read("../../src/app/api/secretaria/professores/route.ts");
  const ui = read("../../src/app/escola/[id]/(portal)/professores/page.tsx");
  assert.match(api, /hasMore: vincList\.length === pageSize/);
  assert.match(api, /column: 'created_at', ascending: false.*column: 'id', ascending: false/);
  assert.match(ui, /const pageSize = 50/);
  assert.match(ui, /json\.page\?\.offset !== \(page - 1\) \* pageSize/);
  assert.match(ui, /if \(!json\.page\.hasMore\) return Array\.from\(byId\.values\(\)\)/);
  assert.match(ui, /byId\.set\(item\.user_id, item\)/);
  assert.doesNotMatch(ui, /pageSize=200/);
});

test("last login is a history signal, not an account lifecycle state", () => {
  const ui = read("../../src/app/escola/[id]/(portal)/professores/page.tsx");
  const presentation = read("../../src/components/professores/TeacherDirectoryPresentation.tsx");
  assert.match(ui, /login_history_available: typeof pp\.has_logged_in === "boolean" \|\| Object\.prototype\.hasOwnProperty\.call\(pp, "last_login"\)/);
  assert.match(ui, /statusFilter === "pendentes" \? p\.login_history_available !== false && !teacherHasLoggedIn\(p\)/);
  assert.match(presentation, /prof\.has_logged_in \?\? Boolean\(prof\.last_login\)/);
  assert.match(ui, /"Já entraram"/);
  assert.match(ui, /"Nunca entraram"/);
  assert.match(presentation, /"Último acesso indisponível"/);
  assert.doesNotMatch(presentation, /<UserCheck size=9[^>]*> Ativo/);
});

test("student manual access never changes academic status or touches archived rows", () => {
  const api = read("../../src/app/api/secretaria/alunos/gerir-acesso/route.ts");
  const block = api.slice(api.indexOf('if (action === "bloquear")'), api.indexOf('} else if (action === "restaurar")'));
  const restore = api.slice(api.indexOf('} else if (action === "restaurar")'), api.indexOf('} else if (action === "reset-senha")'));
  for (const source of [block, restore]) {
    assert.match(source, /\.eq\("escola_id", escolaId\)/);
    assert.match(source, /\.is\("deleted_at", null\)/);
    assert.match(source, /affected\?\.length !== alunoIds\.length/);
    assert.doesNotMatch(source, /\.update\(\{\s*status:/);
  }
  assert.match(restore, /\.eq\("status", "ativo"\)/);
  assert.match(restore, /acesso_bloqueado: false/);
});


test("teacher account status is scoped, live, minimal and read only", () => {
  const api = read("../../src/app/api/escolas/[id]/professores/[profileId]/access-status/route.ts");
  assert.match(api, /klasse_auth_session_live/);
  assert.match(api, /klasse_password_rotation_status/);
  assert.match(api, /\.eq\("escola_id", escolaId\)\.eq\("user_id", profileId\)\.eq\("tenant_type", "k12"\)/);
  assert.match(api, /\.eq\("escola_id", escolaId\)\.eq\("profile_id", profileId\)/);
  assert.match(api, /target\.data\?\.papel === "professor"/);
  assert.ok(api.indexOf("if (!await authorize())") < api.indexOf('callAuthAdminJob(req, "getUserById"'));
  assert.match(api, /account\?\.id !== profileId/);
  assert.match(api, /normal\(profile\.email_auth \|\| profile\.email\)/);
  assert.match(api, /return reply\(\{ ok: true, state \}\)/);
  assert.match(api, /"Cache-Control": "private, no-store"/);
  assert.doesNotMatch(api, /listUsers|updateUserById|\.update\(|\.delete\(/);
});

test("teacher detail exposes recovery and reset without nested drawers", () => {
  const ui = read("../../src/app/escola/[id]/(portal)/professores/page.tsx");
  const presentation = read("../../src/components/professores/TeacherDirectoryPresentation.tsx");
  assert.match(presentation, /!academicOnly && <div className="space-y-2">\s*\{!pedagogical && <TeacherAuthAccess/);
  assert.match(presentation, /return \(\) => controller\.abort\(\)/);
  assert.match(presentation, /result\.key === key/);
  assert.match(presentation, /if \(close\(\)\) onResetPassword\(\)/);
  assert.match(ui, /onRecovery=\{!academicScope \|\| \(scopedSelectedUser\?\.id === detailTarget\.user_id && scopedSelectedUser\.credentials\) \? \(\) => void handleResendInvite\(detailTarget\) : undefined\}/);
  assert.match(ui, /onResetPassword=\{!academicScope \|\| \(scopedSelectedUser\?\.id === detailTarget\.user_id && scopedSelectedUser\.credentials\) \? \(\) => handleResetPassword\(detailTarget\) : undefined\}/);
  assert.match(ui, /recoveryFlight\.current\.has\(prof\.user_id\)/);
  assert.match(ui, /\{\(\(!academicScope && Boolean\(p\.email\)\) \|\| p\.credentials_allowed === true\) && \(/);
});

test("teacher printing is isolated and uses only issued credentials", () => {
  const ui = read("../../src/app/escola/[id]/(portal)/professores/page.tsx");
  const printer = read("../../src/lib/client/student-access-print.ts");
  assert.match(ui, /lastCredentials\.escolaId !== escolaId/);
  assert.match(ui, /printStudentAccessCredentials\(\[\{ login: lastCredentials\.email, senha: lastCredentials\.senha \}\], "teacher"\)/);
  assert.match(printer, /"Portal do Professor"/);
  assert.match(printer, /el\.textContent = value/);
  assert.doesNotMatch(printer, /innerHTML|document\.write|localStorage|sessionStorage/);
});


test("school password change is a scoped request, not a password reset", () => {
  const api = read("../../src/app/api/escolas/[id]/usuarios/require-password-change/route.ts");
  const sql = read("../../../../supabase/ops/candidates/school_require_password_change.sql");
  const staff = read("../../src/app/escola/[id]/(portal)/funcionarios/page.tsx");
  const teachers = read("../../src/app/escola/[id]/(portal)/professores/page.tsx");
  assert.match(api, /userId: z.string\(\).uuid\(\)/);
  assert.match(api, /p_school: access.escolaId, p_user: parsed.data.userId/);
  assert.doesNotMatch(api, /SERVICE_ROLE|updateUserById|senha_temp/);
  assert.match(sql, /actor uuid:=auth.uid\(\)/);
  assert.match(sql, /klasse_teacher_credentials_target_v1\(p_school,p_user\)/);
  assert.match(sql, /school_staff_authorized_v1\(actor,p_school,target_role,'update'\)/);
  assert.match(sql, /password_rotation_id',v_generation/);
  assert.match(sql, /DELETE FROM auth.sessions WHERE user_id=p_user/);
  assert.match(sql, /FROM PUBLIC,anon,authenticated,service_role/);
  assert.doesNotMatch(sql, /SET encrypted_password/);
  assert.match(staff, /Pedir alteração da senha/);
  assert.match(teachers, /A senha actual não muda agora/);
});

test("Director-General recovery follows the existing departmental authority", () => {
  const api = read("../../src/app/api/escolas/[id]/usuarios/resend/route.ts");
  const staff = read("../../src/app/escola/[id]/(portal)/funcionarios/page.tsx");
  assert.match(api, /!access.directorGeneral/);
  assert.match(api, /!canDirectorGeneralManageRole\(target.papel\)/);
  assert.match(staff, /item.active === true && item.email/);
  assert.match(staff, /\{ userId: action.item.user_id, email: action.item.email \}/);
  assert.match(staff, /Pedido aceite. Peça ao funcionário para verificar o e-mail/);
});
