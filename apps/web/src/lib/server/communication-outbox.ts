import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isWahaEnabled, nextRetryAt, normalizeWhatsappPhone, sendWahaTextMessage,
  hashPhone, maskPhone, resolveCommunicationContactByPhone,
} from "@/lib/server/whatsappUtility";
import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import { requireFinanceChargeMessages } from "@/lib/school-profile/guards";
import {
  dispatchSchoolMetaTemplate, resolveActiveTransport,
} from "@/lib/server/school-whatsapp-transport";

// Despacho da fila communication_outbox. Um só executor: o job geral
// (/api/jobs/outbox) e o ciclo de recuperação usam esta função.
type Admin = SupabaseClient<any, any, any>;

type CommunicationOutboxRow = {
  id: string;
  school_id: string | null;
  message_type: string;
  status: string;
  body: string | null;
  metadata: Record<string, any> | null;
  requires_approval: boolean | null;
  approved_by: string | null;
  created_by: string | null;
  retry_count: number | null;
  idempotency_key: string;
  recipient_phone_hash: string | null;
  recipient_phone_masked: string | null;
  recipient_name: string | null;
  provider_message_id: string | null;
  transport: string | null;
  credential_revision: number | null;
  template_key: string | null;
};

type CommunicationRateLimit = {
  max_messages_per_minute: number | null;
  max_messages_per_hour: number | null;
  max_messages_per_day: number | null;
  quiet_hours_start: string | null;
  quiet_hours_end: string | null;
};

async function getConnectedWahaProviderV2(
  admin: Admin,
  schoolId: string
) {
  const { data, error } = await admin
    .from("school_notification_providers")
    .select("session_name,status,is_active_transport,daily_limit,monthly_limit")
    .eq("school_id", schoolId)
    .eq("provider_type", "whatsapp_waha")
    .maybeSingle();

  if (error) throw error;
  if (!data?.session_name) throw new Error("WAHA provider sem session_name");
  if (!data.is_active_transport) throw new Error("SCHOOL_WHATSAPP_TRANSPORT_INACTIVE");
  if (data.status !== "connected") throw new Error(`WAHA provider não conectado (${data.status || "sem status"})`);
  return data as { session_name: string; status: string; daily_limit: number; monthly_limit: number };
}

function minutesFromTime(value: string | null | undefined) {
  const [hours, minutes] = String(value || "00:00").split(":").map((part) => Number(part));
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return 0;
  return hours * 60 + minutes;
}

function luandaMinutesNow() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Luanda",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const hour = Number(parts.find((part) => part.type === "hour")?.value || 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value || 0);
  return hour * 60 + minute;
}

function isQuietHours(limit: CommunicationRateLimit) {
  const start = minutesFromTime(limit.quiet_hours_start || "20:00");
  const end = minutesFromTime(limit.quiet_hours_end || "07:00");
  const now = luandaMinutesNow();
  if (start === end) return false;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

function nextAllowedMorning(limit: CommunicationRateLimit) {
  const endMinutes = minutesFromTime(limit.quiet_hours_end || "07:00");
  const now = new Date();
  const luandaNow = new Date(now.toLocaleString("en-US", { timeZone: "Africa/Luanda" }));
  const target = new Date(luandaNow);
  target.setHours(Math.floor(endMinutes / 60), endMinutes % 60, 0, 0);
  if (target <= luandaNow) target.setDate(target.getDate() + 1);
  return new Date(now.getTime() + (target.getTime() - luandaNow.getTime())).toISOString();
}

async function loadCommunicationRateLimit(
  admin: Admin,
  schoolId: string
) {
  const defaults: CommunicationRateLimit = {
    max_messages_per_minute: 10,
    max_messages_per_hour: 100,
    max_messages_per_day: 500,
    quiet_hours_start: "20:00",
    quiet_hours_end: "07:00",
  };
  const { data } = await admin
    .from("communication_rate_limits")
    .select("max_messages_per_minute,max_messages_per_hour,max_messages_per_day,quiet_hours_start,quiet_hours_end")
    .eq("school_id", schoolId)
    .maybeSingle();
  return { ...defaults, ...(data || {}) };
}

async function hasRateCapacity(
  admin: Admin,
  schoolId: string,
  limit: CommunicationRateLimit
) {
  const now = Date.now();
  const windows = [
    { key: "minute", from: new Date(now - 60_000).toISOString(), max: limit.max_messages_per_minute ?? 10 },
    { key: "hour", from: new Date(now - 60 * 60_000).toISOString(), max: limit.max_messages_per_hour ?? 100 },
    { key: "day", from: new Date(now - 24 * 60 * 60_000).toISOString(), max: limit.max_messages_per_day ?? 500 },
  ] as const;

  for (const window of windows) {
    const { count, error } = await admin
      .from("communication_outbox")
      .select("id", { count: "exact", head: true })
      .eq("school_id", schoolId)
      .in("status", ["sent", "delivered", "read"])
      .gte("sent_at", window.from);
    if (error) throw error;
    if ((count || 0) >= window.max) return { ok: false, window: window.key };
  }

  return { ok: true as const };
}

async function markCommunicationOutbox(
  admin: Admin,
  row: CommunicationOutboxRow,
  patch: Record<string, unknown>,
  eventType: string,
  payload: Record<string, unknown> = {}
) {
  const now = new Date().toISOString();
  await admin
    .from("communication_outbox")
    .update({ ...patch, updated_at: now })
    .eq("id", row.id);

  if (row.school_id) {
    await admin.from("communication_logs").insert({
      outbox_id: row.id,
      school_id: row.school_id,
      event_type: eventType,
      provider: row.transport === "whatsapp_meta" ? "meta" : "waha",
      provider_event_id: typeof patch.provider_message_id === "string" ? patch.provider_message_id : null,
      payload_sanitized: payload,
    });
  }
}

export async function processCommunicationOutbox(admin: Admin) {

  const { data, error } = await (admin as any).rpc("claim_communication_outbox", { p_limit: 25 });
  if (error) throw new Error(`[communication_outbox] ${error.message}`);

  const rows = (data || []) as CommunicationOutboxRow[];
  const providerCache = new Map<string, Awaited<ReturnType<typeof getConnectedWahaProviderV2>>>();
  const limitCache = new Map<string, Awaited<ReturnType<typeof loadCommunicationRateLimit>>>();
  const results: Array<{ id: string; status: string; error?: string }> = [];

  for (const row of rows) {
    const schoolId = row.school_id;
    const retryCount = row.retry_count || 0;

    try {
      if (!schoolId) throw new Error("Mensagem sem school_id");
      if (row.requires_approval && !row.approved_by) throw new Error("Mensagem exige aprovação humana");

      if (row.message_type === "finance_charge") {
        const profile = await resolveSchoolOperatingProfile(admin as any, schoolId, { bypassCache: true });
        const financeGuard = requireFinanceChargeMessages(profile);
        if (!financeGuard.ok) {
          await markCommunicationOutbox(
            admin,
            row,
            {
              status: "cancelled",
              cancelled_at: new Date().toISOString(),
              sending_at: null,
              next_retry_at: null,
              last_error: financeGuard.code,
            },
            "outbox.blocked_finance_model",
            { code: financeGuard.code, finance_model: profile.financeModel }
          );
          results.push({ id: row.id, status: "cancelled", error: financeGuard.code });
          continue;
        }
      }

      let limit = limitCache.get(schoolId);
      if (!limit) {
        limit = await loadCommunicationRateLimit(admin, schoolId);
        limitCache.set(schoolId, limit);
      }

      if (isQuietHours(limit)) {
        await markCommunicationOutbox(
          admin,
          row,
          { status: "queued", next_retry_at: nextAllowedMorning(limit), sending_at: null },
          "outbox.rate_limited",
          { reason: "quiet_hours" }
        );
        results.push({ id: row.id, status: "queued", error: "quiet_hours" });
        continue;
      }

      const capacity = await hasRateCapacity(admin, schoolId, limit);
      if (!capacity.ok) {
        await markCommunicationOutbox(
          admin,
          row,
          { status: "queued", next_retry_at: new Date(Date.now() + 60_000).toISOString(), sending_at: null },
          "outbox.rate_limited",
          { reason: capacity.window }
        );
        results.push({ id: row.id, status: "queued", error: `rate_limit_${capacity.window}` });
        continue;
      }

      const phone = normalizeWhatsappPhone(row.metadata?.phone);
      const body = String(row.body || "").trim();
      if (!phone) throw new Error("Telefone WhatsApp inválido");
      if (!body) throw new Error("Mensagem vazia");

      if (row.transport === "whatsapp_meta") {
        const active = await resolveActiveTransport(admin as any, schoolId);
        const outcome = await dispatchSchoolMetaTemplate(admin as any, {
          schoolId,
          credentialRevision: row.credential_revision,
          phone,
          templateKey: row.template_key,
          variables: (row.metadata?.variables ?? {}) as Record<string, unknown>,
          recipientType: (row as any).recipient_type ?? null,
          dailyLimit: active?.dailyLimit ?? 0,
          monthlyLimit: active?.monthlyLimit ?? 0,
        });
        if (outcome.kind === "accepted") {
          await markCommunicationOutbox(admin, row, {
            status: "sent", provider_message_id: outcome.providerMessageId,
            dispatch_outcome: "accepted", provider_error_code: null,
            sent_at: new Date().toISOString(), last_error: null,
            next_retry_at: null, sending_at: null,
          }, "provider.sent", { provider_message_id: outcome.providerMessageId });
          results.push({ id: row.id, status: "sent" });
        } else if (outcome.kind === "uncertain") {
          // Pode ter sido aceite: fica em sending para reconciliação.
          // Nunca reenviar, nunca cair para WAHA.
          await markCommunicationOutbox(admin, row, {
            dispatch_outcome: "uncertain", provider_error_code: outcome.errorCode,
            last_error: outcome.errorCode, next_retry_at: null,
          }, "provider.uncertain", { error: outcome.errorCode });
          results.push({ id: row.id, status: "uncertain", error: outcome.errorCode });
        } else if (outcome.kind === "inactive" || outcome.retryable) {
          await markCommunicationOutbox(admin, row, {
            status: "queued", sending_at: null,
            next_retry_at: new Date(Date.now() + 15 * 60_000).toISOString(),
            last_error: outcome.errorCode, provider_error_code: outcome.errorCode,
          }, "outbox.transport_waiting", { error: outcome.errorCode });
          results.push({ id: row.id, status: "queued", error: outcome.errorCode });
        } else {
          await markCommunicationOutbox(admin, row, {
            status: "failed", sending_at: null, dispatch_outcome: "not_sent",
            provider_error_code: outcome.errorCode, last_error: outcome.errorCode,
            failed_at: new Date().toISOString(), next_retry_at: null,
          }, "provider.failed_final", { error: outcome.errorCode });
          results.push({ id: row.id, status: "failed", error: outcome.errorCode });
        }
        continue;
      }

      if (!isWahaEnabled()) {
        await markCommunicationOutbox(admin, row, {
          status: "queued", sending_at: null,
          next_retry_at: new Date(Date.now() + 15 * 60_000).toISOString(),
          last_error: "WAHA_DISABLED",
        }, "outbox.transport_waiting", { error: "WAHA_DISABLED" });
        results.push({ id: row.id, status: "queued", error: "WAHA_DISABLED" });
        continue;
      }

      let provider = providerCache.get(schoolId);
      if (!provider) {
        provider = await getConnectedWahaProviderV2(admin, schoolId);
        providerCache.set(schoolId, provider);
      }

      const sendResult = await sendWahaTextMessage({
        sessionName: provider.session_name,
        phone,
        body,
        idempotencyKey: row.idempotency_key || row.id,
      });

      await markCommunicationOutbox(
        admin,
        row,
        {
          status: "sent",
          provider_message_id: sendResult.providerMessageId,
          sent_at: new Date().toISOString(),
          last_error: null,
          next_retry_at: null,
        },
        "provider.sent",
        { provider_message_id: sendResult.providerMessageId }
      );

      if (schoolId) {
        const recipientPhoneHash = row.recipient_phone_hash || hashPhone(phone) || "";
        const recipientPhoneMasked = row.recipient_phone_masked || maskPhone(phone) || "";

        const { data: thread } = await admin
          .from("communication_threads")
          .select("id")
          .eq("school_id", schoolId)
          .eq("contact_phone_hash", recipientPhoneHash)
          .maybeSingle();

        let threadId = thread?.id || null;

        if (!threadId) {
          const contactInfo = await resolveCommunicationContactByPhone(admin, schoolId, phone);

          const { data: newThread, error: createErr } = await admin
            .from("communication_threads")
            .insert({
              school_id: schoolId,
              channel: "whatsapp",
              provider: "waha",
              contact_phone_hash: recipientPhoneHash,
              contact_phone_masked: recipientPhoneMasked,
              contact_name: contactInfo.contactName || row.recipient_name || recipientPhoneMasked,
              contact_role: contactInfo.contactRole,
              linked_entity_type: contactInfo.linkedEntityType,
              linked_entity_id: contactInfo.linkedEntityId,
              status: "open",
              last_message_preview: body.slice(0, 100),
              last_message_at: new Date().toISOString(),
              unread_count: 0
            })
            .select("id")
            .single();

          if (!createErr && newThread) {
            threadId = newThread.id;
          }
        } else {
          await admin
            .from("communication_threads")
            .update({
              last_message_preview: body.slice(0, 100),
              last_message_at: new Date().toISOString(),
              updated_at: new Date().toISOString()
            })
            .eq("id", threadId);
        }

        if (threadId) {
          const { data: existingMsg } = await admin
            .from("communication_messages")
            .select("id")
            .eq("provider_message_id", sendResult.providerMessageId)
            .maybeSingle();

          if (!existingMsg) {
            const senderPhoneHash = hashPhone(provider.session_name) || "";
            await admin
              .from("communication_messages")
              .insert({
                thread_id: threadId,
                school_id: schoolId,
                direction: "outbound",
                channel: "whatsapp",
                provider: "waha",
                provider_message_id: sendResult.providerMessageId,
                provider_event_id: sendResult.providerMessageId,
                sender_phone_hash: senderPhoneHash,
                sender_phone_masked: provider.session_name,
                recipient_phone_hash: recipientPhoneHash,
                recipient_phone_masked: recipientPhoneMasked,
                body: body,
                body_preview: body.slice(0, 100),
                body_sanitized: body,
                message_type: "manual_message",
                status: "sent",
                received_at: new Date().toISOString(),
                sent_by: (row as any).created_by || null
              });
          }
        }
      }

      results.push({ id: row.id, status: "sent" });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const nextRetry = retryCount + 1;
      const failedFinal = nextRetry >= 4;
      await markCommunicationOutbox(
        admin,
        row,
        {
          status: failedFinal ? "failed" : "queued",
          retry_count: nextRetry,
          next_retry_at: failedFinal ? null : nextRetryAt(nextRetry),
          last_error: message,
          failed_at: failedFinal ? new Date().toISOString() : null,
          sending_at: null,
        },
        failedFinal ? "provider.failed_final" : "provider.retry_scheduled",
        { error: message, retry_count: nextRetry }
      );
      results.push({ id: row.id, status: failedFinal ? "failed" : "queued", error: message });
    }
  }

  return results;
}
