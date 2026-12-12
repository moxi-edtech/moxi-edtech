import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
const read = (path: string) => readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
test("voluntary change derives identity from Auth, checks current password and preserves MFA", () => {
  const route = read("app/api/auth/password-rotation/route.ts");
  const start = route.indexOf('if (input.mode === "voluntary") {');
  const end = route.indexOf('if (!state.required && !tokenHash && !verifiedFactors.length)');
  assert.ok(start > 0 && end > start);
  const branch = route.slice(start,end);
  assert.ok(route.includes("input.expectedUserId !== user.id || state.session_stale || state.required"));
  assert.ok(route.indexOf("verifiedFactors.length && !state.aal2") < start);
  assert.ok(branch.includes("signInWithPassword({ email: user.email, password: input.current })"));
  assert.ok(branch.includes("proof.data.user?.id !== user.id"));
  assert.ok(branch.includes("latest.generation !== state.generation"));
  assert.ok(branch.includes("verifiedFactors.length ? supabase : verifier"));
  assert.ok(branch.includes("current_password: input.current"));
  assert.ok(branch.includes('scope: "global"'));
  assert.ok(branch.includes("changed: true"));
  assert.ok(!branch.includes("admin.updateUserById"));
});
test("all three Web account menus mount the same drawer outside the menu", () => {
  for (const file of ["components/layout/klasse/Topbar.tsx","components/aluno/layout/AlunoHeader.tsx","components/layout/PortalLayout.tsx"]) {
    const code = read(file);
    assert.ok(code.includes("<ChangePasswordMenuItem"));
    assert.ok(code.includes("{passwordOpen && <ChangePasswordDrawer"));
  }
  const drawer = read("components/auth/ChangePasswordDrawer.tsx");
  assert.ok(drawer.includes('presentation="drawer"'));
  assert.ok(drawer.includes('mode: "voluntary"'));
  assert.ok(drawer.includes("result?.changed !== true"));
  assert.ok(drawer.includes("expectedUserId: identity"));
  assert.ok(drawer.includes("setCurrent(\"\"); setNext(\"\"); setConfirmation(\"\")"));
  assert.ok(!drawer.includes("localStorage"));
  assert.ok(!drawer.includes("escolaId"));
});
