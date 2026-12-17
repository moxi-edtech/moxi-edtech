import test from "node:test";
import assert from "node:assert/strict";
import { crmEmailClaim, crmEmailContent, crmEmailKey, crmRecipient, crmRecipientHash } from "../../src/lib/crm/email-notification";
import { buildOutboxTransition } from "../../src/lib/server/outbox-transition";

const id = "10000000-0000-4000-8000-000000000001";
test("normalizes canonical recipient, rejects invalid or multi-address input", () => {
  assert.equal(crmRecipient(" SCHOOL@EXAMPLE.TEST "), "school@example.test");
  for (const value of [null, "", "a@x.test,b@y.test", "a@x.test\nBcc: b@y.test", {}])
    assert.equal(crmRecipient(value), null);
  assert.equal(crmRecipientHash("school@example.test").length, 64);
  assert.notEqual(crmRecipientHash("school@example.test"), crmRecipientHash("other@example.test"));
});
test("grouped email content is deterministic and does not disclose tracking links", () => {
  const a = crmEmailContent("school", ["message", "intake_correction", "message"], id);
  assert.deepEqual(a, crmEmailContent("school", ["intake_correction", "message"], id));
  assert.equal(a.actionUrl, null);
  assert.equal(a.omitAction, true);
  assert.equal(a.centroNome, "");
  assert.ok(a.message.includes("correcção"));
  assert.ok(!JSON.stringify(a).includes(id));
  assert.ok(!JSON.stringify(a).includes("#acesso="));
  const b = crmEmailContent("klasse", ["document"], id);
  assert.equal(b.actionUrl, "https://app.klasse.ao/super-admin/onboarding?request=" + id);
  assert.equal(b.omitAction, false);
  assert.equal(crmEmailKey(id), "crm-notification:" + id);
});
test("rejects malformed claims and unsupported kinds", () => {
  const good = { id, onboarding_id: id, recipient_side: "school", kinds: ["message"], locked_by: id, recipient_hash: null, attempts: 1, max_attempts: 5, created_at: "2026-12-05T10:00:00Z" };
  assert.ok(crmEmailClaim.safeParse(good).success);
  for (const patch of [{ kinds: [] }, { kinds: ["arbitrary"] }, { locked_by: "invalid" }, { recipient_side: "other" }, { attempts: 6 }, { recipient_hash: "raw@email.test" }])
    assert.equal(crmEmailClaim.safeParse({ ...good, ...patch }).success, false);
});
test("uses existing outbox transitions and stops after retry limit", () => {
  const now = new Date("2026-12-05T10:00:00Z");
  const failure = buildOutboxTransition({ status: "failed", attempts: 1, maxAttempts: 5, now, lastError: "CRM_EMAIL_PROVIDER_FAILED" });
  assert.equal(failure.status, "failed");
  assert.equal(failure.next_attempt_at, "2026-12-05T10:10:00.000Z");
  assert.equal(failure.locked_by, null);
  assert.equal(buildOutboxTransition({ status: "failed", attempts: 5, maxAttempts: 5, now }).status, "dead");
});
test("existing React Email template renders without tracking capability or default login CTA", async () => {
  const { buildLifecycleReminderEmail } = await import("../../src/lib/mailer");
  const school = await buildLifecycleReminderEmail(crmEmailContent("school", ["message", "document_correction"], id));
  assert.ok(school.html.includes("KLASSE"));
  assert.ok(!school.html.includes("#acesso="));
  assert.ok(!school.html.includes("/login"));
  assert.ok(!school.html.includes("Centro:"));
  assert.ok(school.text.includes("link de acompanhamento"));
  const internal = await buildLifecycleReminderEmail(crmEmailContent("klasse", ["message"], id));
  assert.ok(internal.html.includes("/super-admin/onboarding?request=" + id));
});
