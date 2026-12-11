import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canManageSchoolSecretaries } from "../../src/lib/auth/school-secretaries";
import { sidebarConfig } from "../../src/lib/sidebarNav";

test("only the admin financeiro membership opens Director-General staff management", () => {
  assert.equal(canManageSchoolSecretaries("admin_financeiro"), true);
  for (const role of [null, undefined, "admin", "admin_secretaria", "financeiro", "secretaria", "secretaria_financeiro", "super_admin", "professor", "aluno"]) {
    assert.equal(canManageSchoolSecretaries(role), false);
  }
});

test("operations sidebar contains the staff area exactly once", () => {
  assert.equal(sidebarConfig.operacoes?.filter(item => item.href === "/escola/[escolaId]/operacoes/funcionarios").length, 1);
});

test("Director-General invite uses an exact departmental allowlist and guarded provisioning job", () => {
  const source = readFileSync(new URL("../../src/app/api/escolas/[id]/usuarios/invite/route.ts", import.meta.url), "utf8");
  assert.match(source, /secretaryOnly && papel !== 'secretaria'/);
  assert.match(source, /!access.directorGeneral \|\| !canDirectorGeneralManageRole\(papel\)/);
  assert.match(source, /hasLiveDirectorGeneralStaffSession/);
  assert.match(source, /if \(userId\)/);
  assert.match(source, /'completeSchoolStaffProvision'/);
  assert.doesNotMatch(source, /'updateUserById'/);
  assert.doesNotMatch(source, /'findUserByEmail'/);
});
