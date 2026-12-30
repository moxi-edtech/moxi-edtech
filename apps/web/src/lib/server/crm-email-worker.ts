import "server-only";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { buildLifecycleReminderEmail, sendMail } from "@/lib/mailer";
import { buildOutboxTransition } from "./outbox-transition";
import { crmEmailClaim, crmEmailContent, crmEmailKey, crmRecipient, crmRecipientHash, crmEmailDispatchConfig, crmEmailWithinDispatchWindow, crmCommercialEmailContent } from "@/lib/crm/email-notification";

export async function dispatchCrmEmailNotifications() {
  // Check the exact production database and explicit Cloudflare runtime marker
  // before creating a privileged client or claiming anything.
  const config = crmEmailDispatchConfig(process.env);
  if (!config) return { disabled: true };
  const { internalEmail, activatedAt } = config;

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
      const windowError = crmEmailWithinDispatchWindow(job.created_at, activatedAt);
      if (windowError) {
        await finish("skipped", windowError);
        continue;
      }
      let to: string | null;
      let payload: ReturnType<typeof crmEmailContent>;
      if (job.onboarding_id === null) {
        if (process.env.CRM_COMMERCIAL_EMAIL_ENABLED !== "true") {
          await finish("skipped", "CRM_COMMERCIAL_EMAIL_DISABLED");
          continue;
        }
        const { data: submission, error: submissionError } = await db.from("marketing_leads")
          .select("id,submission_id,crm_lead_id,email,origem,converted_at,metadata_json")
          .eq("id", job.marketing_lead_id).maybeSingle();
        if (submissionError) throw new Error("CRM_COMMERCIAL_EMAIL_SUBMISSION_FAILED");
        if (!submission?.crm_lead_id || !submission.submission_id || !submission.converted_at ||
          !["demonstracao", "diagnostico_gestao"].includes(submission.origem) ||
          submission.metadata_json?.crm_link_source !== "landing_commercial") {
          await finish("skipped", "CRM_COMMERCIAL_EMAIL_SUBMISSION_UNAVAILABLE");
          continue;
        }
        const { data: lead, error: leadError } = await db.from("crm_leads")
          .select("id,email,archived_at,etapa").eq("id", submission.crm_lead_id).maybeSingle();
        if (leadError) throw new Error("CRM_COMMERCIAL_EMAIL_LEAD_FAILED");
        const contact = crmRecipient(submission.email);
        if (!lead || lead.archived_at || lead.etapa === "perdido" || !contact ||
          crmRecipient(lead.email) !== contact ||
          (job.recipient_side === "school" && job.recipient_hash !== crmRecipientHash(contact))) {
          await finish("skipped", "CRM_COMMERCIAL_EMAIL_LEAD_OR_RECIPIENT_UNAVAILABLE");
          continue;
        }
        to = job.recipient_side === "school" ? contact : internalEmail;
        payload = crmCommercialEmailContent(job.recipient_side);
      } else {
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
        to = job.recipient_side === "school" ? crmRecipient(request.escola_email) : internalEmail;
        payload = crmEmailContent(job.recipient_side, job.kinds, job.onboarding_id);
      }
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
      const lateWindowError = crmEmailWithinDispatchWindow(job.created_at, activatedAt);
      if (lateWindowError) {
        await finish("skipped", lateWindowError);
        continue;
      }
      const mail = await buildLifecycleReminderEmail(payload);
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
