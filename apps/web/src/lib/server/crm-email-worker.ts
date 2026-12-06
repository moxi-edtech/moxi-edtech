import "server-only";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { buildLifecycleReminderEmail, sendMail } from "@/lib/mailer";
import { buildOutboxTransition } from "./outbox-transition";
import { crmEmailClaim, crmEmailContent, crmEmailKey, crmRecipient, crmRecipientHash } from "@/lib/crm/email-notification";

export async function dispatchCrmEmailNotifications() {
  // Preview deployments and installations without an explicit release flag must never send.
  if (process.env.VERCEL_ENV !== "production" || process.env.CRM_EMAIL_NOTIFICATIONS_ENABLED !== "true")
    return { disabled: true };
  const internalEmail = crmRecipient(process.env.CRM_NOTIFICATIONS_EMAIL);
  if (!internalEmail?.endsWith("@klasse.ao") || !process.env.RESEND_API_KEY?.trim())
    throw new Error("CRM_EMAIL_CONFIGURATION_REQUIRED");

  const db = supabaseServerRole() as any;
  const { data, error } = await db.rpc("crm_claim_email_notifications", { p_limit: 10 });
  if (error) throw new Error("CRM_EMAIL_CLAIM_FAILED");
  const counts = { claimed: 0, sent: 0, skipped: 0, failed: 0, stale: 0 };
  for (const raw of data ?? []) {
    const parsed = crmEmailClaim.safeParse(raw);
    if (!parsed.success) throw new Error("CRM_EMAIL_INVALID_CLAIM");
    const job = parsed.data;
    counts.claimed++;
    const update = async (patch: Record<string, unknown>) => {
      const result = await db.from("crm_email_notifications").update(patch)
        .eq("id", job.id).eq("status", "processing").eq("locked_by", job.locked_by).select("id").maybeSingle();
      if (result.error) throw new Error("CRM_EMAIL_PERSIST_FAILED");
      return !!result.data;
    };
    const finish = async (status: "sent" | "skipped" | "failed", code?: string) => {
      const now = new Date();
      const next = status === "skipped"
        ? { status, processed_at: now.toISOString(), next_attempt_at: now.toISOString(), last_error: code, locked_at: null, locked_by: null }
        : buildOutboxTransition({ status, attempts: job.attempts, maxAttempts: job.max_attempts, now, lastError: code });
      if (await update(next)) counts[status]++;
      else counts.stale++;
    };
    try {
      const { data: request, error: requestError } = await db.from("onboarding_requests")
        .select("id,crm_lead_id,status,escola_email").eq("id", job.onboarding_id).maybeSingle();
      if (requestError) throw new Error("CRM_EMAIL_REQUEST_FAILED");
      if (!request || !request.crm_lead_id || request.status === "cancelado") {
        await finish("skipped", "CRM_EMAIL_REQUEST_UNAVAILABLE");
        continue;
      }
      const { data: lead, error: leadError } = await db.from("crm_leads")
        .select("id,onboarding_request_id,archived_at").eq("id", request.crm_lead_id)
        .eq("onboarding_request_id", job.onboarding_id).maybeSingle();
      if (leadError) throw new Error("CRM_EMAIL_LEAD_FAILED");
      if (!lead || lead.archived_at) {
        await finish("skipped", "CRM_EMAIL_LEAD_UNAVAILABLE");
        continue;
      }
      // Never use unreviewed email submitted in an intake draft.
      const to = job.recipient_side === "school" ? crmRecipient(request.escola_email) : internalEmail;
      if (!to) {
        await finish("skipped", "CRM_EMAIL_NO_RECIPIENT");
        continue;
      }
      const hash = crmRecipientHash(to);
      if (job.recipient_hash && job.recipient_hash !== hash) {
        await finish("skipped", "CRM_EMAIL_RECIPIENT_CHANGED");
        continue;
      }
      if (!await update({ recipient_hash: hash })) {
        counts.stale++;
        continue;
      }
      // Do not issue an email outside the retry window, even after a slow claim.
      if (Date.now() - Date.parse(job.created_at) > 20 * 60 * 60 * 1000) {
        await finish("skipped", "CRM_EMAIL_RETRY_WINDOW_EXPIRED");
        continue;
      }
      const mail = await buildLifecycleReminderEmail(crmEmailContent(job.recipient_side, job.kinds, job.onboarding_id));
      const result = await sendMail({ to, ...mail, idempotencyKey: crmEmailKey(job.id) });
      if (!result.ok) throw new Error("CRM_EMAIL_PROVIDER_FAILED");
      // Provider acceptance, not proof of mailbox delivery.
      await finish("sent");
    } catch {
      await finish("failed", "CRM_EMAIL_SEND_OR_PERSIST_FAILED");
    }
  }
  return counts;
}
