import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canDirectorGeneralManageRole, canAssignInstitutionalStaff, isInstitutionalStaffRole, schoolStaffPapelSchema, INSTITUTIONAL_STAFF_ROLES, INSTITUTIONAL_STAFF_LABELS } from "../../src/lib/auth/institutional-staff";

test("director roles are distinct exact staff roles and have clear labels", () => {
  for (const role of INSTITUTIONAL_STAFF_ROLES) {
    assert.equal(schoolStaffPapelSchema.parse(role), role);
    assert.ok(isInstitutionalStaffRole(role));
    assert.ok(INSTITUTIONAL_STAFF_LABELS[role].startsWith("Director"));
  }
  assert.equal(isInstitutionalStaffRole("admin_escola"), false);
  assert.equal(schoolStaffPapelSchema.safeParse("coordenador").success, false);
  assert.equal(schoolStaffPapelSchema.parse("secretaria"), "secretaria");
});

test("only existing exact administrators or a verified global actor may assign directors", () => {
  for (const role of ["admin", "admin_escola", "staff_admin"]) {
    assert.ok(canAssignInstitutionalStaff(role,false));
  }
  for (const role of ["diretor","diretor_pedagogico","admin_financeiro","admin_secretaria","secretaria","professor","aluno",null]) {
    assert.equal(canAssignInstitutionalStaff(role,false),false);
  }
  assert.ok(canAssignInstitutionalStaff(null,true));
});

test("staff routes preserve canonical lifecycle and gated exact profile", () => {
  const base="src/app/api/escolas/[id]/usuarios/";
  const invite=readFileSync(base+"invite/route.ts","utf8");
  const update=readFileSync(base+"update/route.ts","utf8");
  const toggle=readFileSync(base+"toggle/route.ts","utf8");
  assert.ok(invite.indexOf("!institutionalStaffEnabled()") < invite.indexOf("'createUser'"));
  assert.match(invite,/isInstitutionalStaffRole\(papel\) \? papel : mapPapelToGlobalRole\(papel\)/);
  assert.match(invite,/'completeSchoolStaffProvision'/);
  for(const source of [update,toggle]) {
    assert.match(source, /'schoolStaffLifecycle'/);
    assert.match(source, /canAssignInstitutionalStaff/);
  }
  const form=readFileSync("src/app/escola/[id]/(portal)/funcionarios/novo/page.tsx","utf8");
  assert.match(form,/INSTITUTIONAL_STAFF_ROLES.map\(role => <option key=\{role\} value=\{role\} disabled=\{!institutionalAvailable\}/);
  assert.match(form,/papel: secretaryOnly \? "secretaria" : form.papel/);
});

import {papelEscolaSchema,K12_ADMIN_ROLE_GROUP,K12_FINANCEIRO_ROLE_GROUP} from "../../src/lib/roles";
import {deriveSuperAdminSchoolRoleAssignment} from "../../src/lib/superAdminRoleAssignment";
test("catalog recognizes pedagogical director without legacy admin or finance inheritance",()=>{
 assert.equal(papelEscolaSchema.parse("diretor_pedagogico"),"diretor_pedagogico");
 assert.ok(!(K12_ADMIN_ROLE_GROUP as readonly string[]).includes("diretor_pedagogico"));
 assert.ok(!(K12_FINANCEIRO_ROLE_GROUP as readonly string[]).includes("diretor_pedagogico"));
 assert.deepEqual(deriveSuperAdminSchoolRoleAssignment({papelEscola:"diretor_pedagogico"}),{papel:null,profileRole:null});
 const bootstrap=readFileSync("src/lib/escolas/create-school.ts","utf8");
 assert.match(bootstrap,/p => p !== "diretor_pedagogico"/);
});

test("institutional availability is checked before Auth creation and both forms use the canonical route", () => {
  const invite=readFileSync("src/app/api/escolas/[id]/usuarios/invite/route.ts","utf8");
  const superForm=readFileSync("src/app/super-admin/usuarios/novo/page.tsx","utf8");
  const staffForm=readFileSync("src/app/escola/[id]/(portal)/funcionarios/novo/page.tsx","utf8");
  assert.ok(invite.indexOf('supabase.rpc("institutional_staff_provision_available_v1"') < invite.indexOf("'createUser'"));
  assert.match(invite,/export async function GET/);
  assert.match(superForm,/institutionalAvailable/);
  assert.match(superForm,/institutional \? `\/api\/escolas\//);
  assert.match(superForm,/director|diretor_pedagogico/);
  assert.match(superForm,/json.senha_temp/);
  assert.match(staffForm,/institutionalAvailable/);
});


import { classifyStaffAvailability } from "../../src/lib/auth/institutional-staff-availability";

test("availability distinguishes authorization, expired session, and failed query; only explicit success enables selection", () => {
  assert.equal(classifyStaffAvailability(200, { ok: true, institutionalStaff: true }), "available");
  assert.equal(classifyStaffAvailability(200, { ok: true, institutionalStaff: false }), "unavailable");
  assert.equal(classifyStaffAvailability(401, {}), "session");
  assert.equal(classifyStaffAvailability(403, {}), "unavailable");
  for (const status of [200, 429, 503]) {
    assert.equal(classifyStaffAvailability(status, null), "error");
    assert.equal(classifyStaffAvailability(status, { institutionalStaff: true }), "error");
  }
});

test("both forms show exact institutional roles while awaiting server authority and never skip the query on a client flag", () => {
  const superForm = readFileSync("src/app/super-admin/usuarios/novo/page.tsx", "utf8");
  const staffForm = readFileSync("src/app/escola/[id]/(portal)/funcionarios/novo/page.tsx", "utf8");
  const hook = readFileSync("src/hooks/useInstitutionalStaffAvailability.ts", "utf8");
  for (const form of [superForm, staffForm]) {
    assert.match(form, /useInstitutionalStaffAvailability/);
    assert.match(form, /<InstitutionalStaffAvailability/);
    assert.doesNotMatch(form, /institutionalStaffEnabled\(/);
  }
  assert.match(superForm, /Object.entries\(ROLE_DISPLAY_NAMES\).map/);
  assert.match(superForm, /disabled=\{isInstitutionalStaffRole\(value\) && !institutionalAvailable\}/);
  assert.match(hook, /result\?\.schoolId === schoolId && result.revision === revision/);
  assert.match(hook, /controller.abort\(\)/);
  assert.match(hook, /cache: "no-store"/);
});


test("Director-General manages only exact departmental staff; teachers retain their academic writer", () => {
  for (const role of ["secretaria", "financeiro", "diretor_pedagogico"]) assert.ok(canDirectorGeneralManageRole(role));
  for (const role of ["admin_financeiro", "admin", "admin_escola", "staff_admin", "diretor", "global_admin", "super_admin", "professor", "aluno", "secretaria_financeiro", null]) {
    assert.equal(canDirectorGeneralManageRole(role), false);
  }
  assert.equal(canAssignInstitutionalStaff("admin_financeiro", false, "diretor"), false);
  assert.equal(canAssignInstitutionalStaff("admin_financeiro", false, "diretor_pedagogico"), true);
  const page = readFileSync("src/app/escola/[id]/(portal)/operacoes/funcionarios/page.tsx", "utf8");
  assert.match(page, /!access.directorGeneral/);
  assert.match(page, /<FuncionariosPage embedded directorGeneral/);
  assert.doesNotMatch(page, /secretaryOnly/);
  const list = readFileSync("src/app/api/escolas/[id]/funcionarios/route.ts", "utf8");
  assert.match(list, /director_general_staff_directory_v1/);
  for (const route of ["invite","update","toggle"]) {
    const source = readFileSync(`src/app/api/escolas/[id]/usuarios/${route}/route.ts`, "utf8");
    assert.match(source, /canDirectorGeneralManageRole\(papel\)/);
    assert.match(source, /hasLiveDirectorGeneralStaffSession/);
  }
});
