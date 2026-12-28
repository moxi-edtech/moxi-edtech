import test from "node:test";
import assert from "node:assert/strict";
import { crmEmailClaim, crmEmailContent, crmEmailKey, crmRecipient, crmRecipientHash, crmEmailDispatchConfig, crmEmailWithinDispatchWindow, crmCommercialEmailContent } from "../../src/lib/crm/email-notification";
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

const activation = "2026-12-28T15:00:00.000Z";
const now = Date.parse("2026-12-28T15:30:00.000Z");
const enabledEnv = {
  CRM_EMAIL_RUNTIME: "cloudflare-production", CRM_EMAIL_NOTIFICATIONS_ENABLED: "true",
  CRM_EMAIL_ACTIVATED_AT: activation, CRM_NOTIFICATIONS_EMAIL: "crm@klasse.ao",
  CRM_EMAIL_PRODUCTION_DB_URL: "https://abcdefghijklmnopqrst.supabase.co",
  NEXT_PUBLIC_APP_URL: "https://app.klasse.ao",
  SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
  RESEND_API_KEY: "synthetic-test-key", SUPABASE_SERVICE_ROLE_KEY: "synthetic-test-role",
};
test("Cloudflare production requires explicit runtime opt-in, independent exact DB binding, canonical app and activation cutoff; legacy flags do not send", () => {
  assert.deepEqual(crmEmailDispatchConfig(enabledEnv, now), { internalEmail: "crm@klasse.ao", activatedAt: Date.parse(activation) });
  assert.equal(crmEmailDispatchConfig({ ...enabledEnv, CRM_EMAIL_RUNTIME: undefined, VERCEL_ENV: "production" }, now), null);
  assert.equal(crmEmailDispatchConfig({ ...enabledEnv, CRM_EMAIL_NOTIFICATIONS_ENABLED: "false" }, now), null);
  for (const patch of [
    { VERCEL_ENV: "production" }, { SUPABASE_URL: "https://hjmcxqchhqrjxdwrootk.supabase.co" },
    { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co.evil.invalid" },
    { CRM_EMAIL_PRODUCTION_DB_URL: undefined },
    { CRM_EMAIL_PRODUCTION_DB_URL: "https://abcdefghijklmnopqrst.supabase.co.evil.invalid" },
    { CRM_EMAIL_PRODUCTION_DB_URL: "https://hjmcxqchhqrjxdwrootk.supabase.co" },
    { NEXT_PUBLIC_APP_URL: undefined }, { NEXT_PUBLIC_APP_URL: "https://klasse-app-homologacao.example.invalid" },
    { CRM_EMAIL_PRODUCTION_DB_URL: "https://hjmcxqchhqrjxdwrootk.supabase.co", SUPABASE_URL: "https://hjmcxqchhqrjxdwrootk.supabase.co", NEXT_PUBLIC_APP_URL: "https://klasse-app-homologacao.example.invalid" },
    { NEXT_PUBLIC_SUPABASE_URL: "https://hjmcxqchhqrjxdwrootk.supabase.co" },
    { CRM_EMAIL_ACTIVATED_AT: undefined }, { CRM_EMAIL_ACTIVATED_AT: "2030-01-01T00:00:00.000Z" },
    { CRM_NOTIFICATIONS_EMAIL: "someone@example.test" }, { RESEND_API_KEY: "" }, { SUPABASE_SERVICE_ROLE_KEY: "" },
  ]) assert.throws(() => crmEmailDispatchConfig({ ...enabledEnv, ...patch }, now), /CRM_EMAIL_CONFIGURATION_REQUIRED/);
});
test("CRM dispatch skips all pre-activation, invalid, future or stale events without replay", () => {
  const cutoff = Date.parse(activation);
  assert.equal(crmEmailWithinDispatchWindow(activation, cutoff, now), null);
  assert.equal(crmEmailWithinDispatchWindow("2026-12-28T14:59:59.999Z", cutoff, now), "CRM_EMAIL_BEFORE_ACTIVATION");
  assert.equal(crmEmailWithinDispatchWindow("invalid", cutoff, now), "CRM_EMAIL_BEFORE_ACTIVATION");
  assert.equal(crmEmailWithinDispatchWindow("2026-12-29T13:00:00.000Z", cutoff, now), "CRM_EMAIL_BEFORE_ACTIVATION");
  assert.equal(crmEmailWithinDispatchWindow(activation, cutoff, cutoff + 20 * 3600000 + 1), "CRM_EMAIL_RETRY_WINDOW_EXPIRED");
});


test("commercial claim cannot mix a lead with an onboarding or different event types", () => {
  const lead = {
    id, onboarding_id: null, marketing_lead_id: id, recipient_side: "school",
    kinds: ["lead_received"], locked_by: id, recipient_hash: "a".repeat(64),
    attempts: 1, max_attempts: 5, created_at: activation,
  };
  assert.ok(crmEmailClaim.safeParse(lead).success);
  for (const patch of [
    { onboarding_id: id }, { marketing_lead_id: undefined }, { marketing_lead_id: null },
    { kinds: ["message"] }, { kinds: ["lead_received", "document"] },
    { kinds: ["lead_received", "lead_received"] },
  ]) assert.equal(crmEmailClaim.safeParse({ ...lead, ...patch }).success, false);
});
test("real commercial confirmation email includes existing branding and no private links or tracking identifiers", async () => {
  const { buildLifecycleReminderEmail } = await import("../../src/lib/mailer");
  const school = await buildLifecycleReminderEmail(crmCommercialEmailContent("school"));
  assert.match(school.subject, /Recebemos o seu pedido/);
  assert.match(school.text, /Recebemos o seu pedido/);
  assert.ok(school.html.includes("KLASSE"));
  assert.ok(!school.html.includes("#acesso="));
  assert.ok(!school.html.includes("/login"));
  assert.ok(!school.html.includes(id));
  const internal = await buildLifecycleReminderEmail(crmCommercialEmailContent("klasse"));
  assert.match(internal.subject, /Novo pedido comercial/);
  assert.ok(internal.html.includes("/super-admin/analise/comercial"));
  assert.ok(!internal.html.includes("#acesso="));
});
