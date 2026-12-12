import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canDirectorGeneralManageRole, canAssignInstitutionalStaff, isInstitutionalStaffRole, schoolStaffPapelSchema, INSTITUTIONAL_STAFF_ROLES, INSTITUTIONAL_STAFF_LABELS, isSuperAdminCanonicalStaffRole, SCHOOL_STAFF_DISPLAY_LABELS } from "../../src/lib/auth/institutional-staff";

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
  const invite=readFileSync("src/lib/auth/school-staff-provision.server.ts","utf8");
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
  const invite=readFileSync("src/lib/auth/school-staff-provision.server.ts","utf8");
  const superForm=readFileSync("src/app/super-admin/usuarios/novo/page.tsx","utf8");
  const staffForm=readFileSync("src/app/escola/[id]/(portal)/funcionarios/novo/page.tsx","utf8");
  assert.ok(invite.indexOf('supabase.rpc("institutional_staff_provision_available_v1"') < invite.indexOf("'createUser'"));
  assert.match(invite,/export async function getSchoolStaffAvailability/);
  assert.match(superForm,/institutionalAvailable/);
  assert.match(superForm,/institutional \? `\/api\/super-admin\/users\/institutional/);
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
    const source = readFileSync(route === "invite" ? "src/lib/auth/school-staff-provision.server.ts" : `src/app/api/escolas/[id]/usuarios/${route}/route.ts`, "utf8");
    assert.match(source, /canDirectorGeneralManageRole\(papel\)/);
    assert.match(source, /hasLiveDirectorGeneralStaffSession/);
  }
});

test("global staff route uses live global authority without a school membership and shares canonical staff writer", () => {
 const globalRoute=readFileSync("src/app/api/super-admin/users/institutional/route.ts","utf8");
 const schoolRoute=readFileSync("src/app/api/escolas/[id]/usuarios/invite/route.ts","utf8");
 const access=readFileSync("src/lib/auth/resolve-school-staff-access.ts","utf8");
 const writer=readFileSync("src/lib/auth/school-staff-provision.server.ts","utf8");
 const job=readFileSync("src/lib/auth/school-staff-admin.server.ts","utf8");
 const endpoint=readFileSync("src/app/api/jobs/auth-admin/route.ts","utf8");
 assert.match(globalRoute,/getSchoolStaffAvailability\(school.data, true\)/);
 assert.match(globalRoute,/provisionSchoolStaff\(req, school.data, true\)/);
 assert.match(schoolRoute,/provisionSchoolStaff\(req, \(await params\).id\)/);
 assert.ok(access.indexOf("if (globalActor) return") < access.indexOf('client.from("escola_users")'));
 assert.ok(access.indexOf("if (requireGlobal) return null") < access.indexOf('client.from("escola_users")'));
 assert.match(writer,/resolveSchoolStaffAccess\(supabase, requesterId, escolaParam, requireGlobal\)/);
 assert.match(writer,/requireGlobal && !isSuperAdminCanonicalStaffRole\(papel\)/);
 assert.match(writer,/requireGlobal && \(!access.globalActor \|\| access.tenantType !== "k12" \|\| !await hasLiveDirectorGeneralStaffSession/);
 assert.ok(writer.indexOf("supabase.auth.getUser()") < writer.indexOf("callSchoolStaffAdminJob('createUser'"));
 assert.ok(writer.indexOf('supabase.rpc("institutional_staff_provision_available_v1"') < writer.indexOf("callSchoolStaffAdminJob('createUser'"));
 assert.doesNotMatch(writer,/callAuthAdminJob/);
 assert.match(job,/import "server-only"/);
 assert.doesNotMatch(job,/fetch\(/);
 assert.match(job,/complete_school_staff_provision_v1/);
 assert.match(job,/school_staff_lifecycle_v1/);
 assert.match(job,/markTemporaryPassword/);
 assert.match(endpoint,/if \(!expected \|\| token !== expected\)/);
 assert.match(endpoint,/executeSchoolStaffAdminAction\(admin, "createUser", payload\)/);
});

import { getDefaultK12PortalPathForRole } from "../../src/lib/permissions";
test("canonical school staff selections keep identity separate from presentation", () => {
  for (const [role, label, portal] of [
    ["admin_financeiro", "Director-Geral", "/operacoes/dashboard"],
    ["diretor_pedagogico", "Director Pedagógico", "/admin/dashboard"],
    ["secretaria", "Secretaria", "/secretaria"],
    ["diretor", "Director da escola", "/direccao"],
  ] as const) {
    assert.equal(isSuperAdminCanonicalStaffRole(role), true);
    assert.equal(SCHOOL_STAFF_DISPLAY_LABELS[role], label);
    assert.equal(getDefaultK12PortalPathForRole(role, "s"), "/escola/s" + portal);
  }
  assert.equal(isSuperAdminCanonicalStaffRole("admin"), false);
  assert.equal(isSuperAdminCanonicalStaffRole("admin_escola"), false);
  assert.equal(isSuperAdminCanonicalStaffRole("super_admin"), false);
  assert.equal(getDefaultK12PortalPathForRole("admin", "s"), "/escola/s/admin/dashboard");
  assert.notEqual(SCHOOL_STAFF_DISPLAY_LABELS.admin, SCHOOL_STAFF_DISPLAY_LABELS.diretor_pedagogico);
  const form = readFileSync("src/app/super-admin/usuarios/novo/page.tsx", "utf8");
  assert.match(form, /const institutional = isSuperAdminCanonicalStaffRole\(formData.papel\)/);
  assert.match(form, /papel: "",/);
  const writer = readFileSync("src/lib/auth/school-staff-provision.server.ts", "utf8");
  assert.match(writer, /requireGlobal && !isSuperAdminCanonicalStaffRole\(json\?\.papel\)/);
  const generic = readFileSync("src/app/api/super-admin/users/create/route.ts", "utf8");
  assert.match(generic, /isSuperAdminCanonicalStaffRole\(normalizePapel/);
  assert.ok(generic.indexOf("isSuperAdminCanonicalStaffRole(normalizePapel") < generic.indexOf('"createUser"'));
});
