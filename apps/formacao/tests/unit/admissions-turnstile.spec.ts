import test from "node:test";
import assert from "node:assert/strict";
import { verifyAdmissionsTurnstile } from "../../lib/admissions-turnstile";
const unavailable = () => { throw new Error("unexpected network request"); };
const configured = { production: true, secret: "unit-fixture-not-a-real-credential" };
test("missing configuration and missing token fail before a network call", async () => {
  assert.deepEqual(await verifyAdmissionsTurnstile("sample", { production: true }, unavailable), { ok: false, status: 503 });
  assert.deepEqual(await verifyAdmissionsTurnstile(undefined, configured, unavailable), { ok: false, status: 400 });
});
test("production verification binds both the host and the action", async () => {
  const verify = (result: object) => verifyAdmissionsTurnstile("sample", configured, async () => Response.json(result));
  assert.deepEqual(await verify({ success: true, hostname: "localhost", action: "formacao_inscricao" }), { ok: false, status: 403 });
  assert.deepEqual(await verify({ success: true, hostname: "formacao.klasse.ao", action: "different" }), { ok: false, status: 403 });
  assert.deepEqual(await verify({ success: true, hostname: "formacao.klasse.ao", action: "formacao_inscricao" }), { ok: true });
});
test("upstream failures fail closed", async () => {
  assert.deepEqual(await verifyAdmissionsTurnstile("sample", configured, async () => { throw new Error("offline"); }), { ok: false, status: 503 });
});
