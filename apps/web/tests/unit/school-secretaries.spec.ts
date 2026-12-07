import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canManageSchoolSecretaries } from "../../src/lib/auth/school-secretaries";
import { sidebarConfig } from "../../src/lib/sidebarNav";

test("only the admin financeiro membership opens secretary management", () => {
  assert.equal(canManageSchoolSecretaries("admin_financeiro"), true);
  for (const role of [null, undefined, "admin", "admin_secretaria", "financeiro", "secretaria", "secretaria_financeiro", "super_admin", "professor", "aluno"]) {
    assert.equal(canManageSchoolSecretaries(role), false);
  }
});

test("operations sidebar contains the staff area exactly once", () => {
  assert.equal(sidebarConfig.operacoes?.filter(item => item.href === "/escola/[escolaId]/operacoes/funcionarios").length, 1);
});

test("restricted invite does not resolve or update existing global identities", () => {
  const source = readFileSync(new URL("../../src/app/api/escolas/[id]/usuarios/invite/route.ts", import.meta.url), "utf8");
  assert.match(source, /secretaryOnly && papel !== 'secretaria'/);
  assert.match(source, /secretaryOnly && userId/);
  assert.match(source, /if \(!secretaryOnly && !userId\) \{\s*userId = await resolveExistingUserId/);
  assert.match(source, /if \(!secretaryOnly\) await callAuthAdminJob\(req, 'updateUserById'/);
  assert.match(source, /body.scope === 'secretaria' && !secretaryOnly/);
});
