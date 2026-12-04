import assert from "node:assert/strict";
import test from "node:test";
import { markTemporaryPassword } from "../../src/lib/auth/temporary-password";

test("password creation and reset record a new server generation and preserve metadata", () => {
  const input = { password: "Temporary1!", app_metadata: { role: "admin", escola_id: "school" }, user_metadata: { nome: "Staff", must_change_password: false } };
  const first = markTemporaryPassword(input);
  const second = markTemporaryPassword(input);
  assert.equal(first.app_metadata.role, "admin");
  assert.equal(first.app_metadata.escola_id, "school");
  assert.equal(first.user_metadata.nome, "Staff");
  assert.equal(first.user_metadata.must_change_password, true);
  const a = first.app_metadata as Record<string, unknown>;
  const b = second.app_metadata as Record<string, unknown>;
  assert.match(String(a.password_rotation_id), /^[0-9a-f-]{36}$/);
  assert.notEqual(a.password_rotation_id, b.password_rotation_id);
  assert.equal(input.user_metadata.must_change_password, false);
});

test("unrelated Auth updates and passwordless creation remain unchanged", () => {
  const input = { email: "staff@example.test", app_metadata: { role: "admin" } };
  assert.strictEqual(markTemporaryPassword(input), input);
  assert.strictEqual(markTemporaryPassword({ ...input, password: "" }).app_metadata, input.app_metadata);
});
