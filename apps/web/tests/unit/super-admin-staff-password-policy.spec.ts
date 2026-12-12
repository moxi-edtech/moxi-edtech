import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
test("canonical global provisioning explicitly carries the password and rotation choice", () => {
  const form = read("app/super-admin/usuarios/novo/page.tsx");
  const writer = read("lib/auth/school-staff-provision.server.ts");
  const dispatcher = read("lib/auth/school-staff-admin.server.ts");
  assert.ok(form.includes('mustChange: formData.mustChange !== "no"'));
  assert.ok(form.includes('tempPassword: payload.tempPassword'));
  assert.ok(writer.includes('!requireGlobal || body.mustChange !== false'));
  assert.ok(writer.includes('!requireGlobal && (body.tempPassword != null || body.mustChange !== undefined)'));
  assert.ok(writer.indexOf('!access.globalActor') < writer.indexOf('assignedPassword'));
  assert.ok(writer.includes('assignedPassword ?? generateStrongPassword(16)'));
  assert.ok(writer.includes('userCreated && tempPassword && !requireGlobal'));
  assert.ok(writer.includes("'Cache-Control': 'private, no-store'"));
  assert.ok(dispatcher.includes('requireRotation = true'));
  assert.ok(dispatcher.includes('requireRotation ? markTemporaryPassword'));
});
