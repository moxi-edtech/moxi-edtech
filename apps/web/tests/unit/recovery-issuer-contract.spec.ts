import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
test("all five recovery requests share a stateless public-key issuer", () => {
  const helper = read("lib/auth/recovery-issuer.ts");
  assert.match(helper, /flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false/);
  assert.match(helper, /new URL\("\/reset-password", origin\)/);
  assert.doesNotMatch(helper, /SERVICE_ROLE|supabaseServer|createBrowserClient|signInWithPassword|updateUser|generateLink/);
  for (const path of ["components/auth/RecoveryRequestForm.tsx", "app/api/escolas/[id]/usuarios/resend/route.ts", "app/api/super-admin/users/resend-invite/route.ts", "app/api/super-admin/users/reset-password/route.ts", "app/api/super-admin/users/create/route.ts"]) {
    const source = read(path);
    assert.match(source, /await requestPasswordRecovery\(/);
    assert.doesNotMatch(source, /\.resetPasswordForEmail\(/);
  }
});
