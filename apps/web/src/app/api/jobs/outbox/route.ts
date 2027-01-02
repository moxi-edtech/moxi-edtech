import { deliverStudentAccessInvitation } from "@/lib/student-integrity/deliver-access-invitation";
import { prepareStudentAccess } from "@/lib/student-integrity/provision-access";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createActivationToken } from "@/lib/activationLink";
import {
  isWahaEnabled,
  nextRetryAt,
  normalizeWhatsappPhone,
  sendWahaTextMessage,
  hashPhone,
  maskPhone,
  resolveCommunicationContactByPhone,
  toWahaMessageId,
} from "@/lib/server/whatsappUtility";
import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import { requireFinanceChargeMessages } from "@/lib/school-profile/guards";
import { sendMail, buildLifecycleReminderEmail, buildKlasseEmailHtml } from "@/lib/mailer";
import { billingEmailCopy } from "@/lib/billing/subscription-email";
import { registeredPaymentEmail } from "@/lib/financeiro/manual-email";
import { outboxErrorCode } from "@/lib/server/outbox-error";
import { buildOutboxTransition } from "@/lib/server/outbox-transition";
import {
  isAcademicEmailPayload,
  parseAcademicEmailPayload,
} from "@/lib/notificacoes/academic-email-report";
import { renderAcademicEmail } from "@/lib/notificacoes/academic-email-render";
import {
  dispatchSchoolMetaTemplate, resolveActiveTransport,
} from "@/lib/server/school-whatsapp-transport";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type OutboxEvent = {
  id: string;
  escola_id: string;
  event_type: string;
  dedupe_key?: string | null;
  idempotency_key?: string | null;
  payload: Record<string, any> | null;
  status: string;
  attempts: number;
  max_attempts?: number | null;
  next_attempt_at: string;
  created_at: string;
  processed_at: string | null;
  last_error: string | null;
};

type NotificationOutboxRow = {
  id: string;
  escola_id: string;
  aluno_id: string;
  canal: string;
  destino: string | null;
  mensagem: string | null;
  status: string;
  request_id: string;
  transport?: string | null;
  credential_revision?: number | null;
  payload?: Record<string, any> | null;
};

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

function resolveJobToken(req: Request) {
  return (
    req.headers.get("x-job-token") ||
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "")
  );
}

function isAuthorizedJobRequest(req: Request) {
  const token = resolveJobToken(req);
  const expectedTokens = [process.env.OUTBOX_JOB_TOKEN, process.env.CRON_SECRET]
    .map((value) => String(value || "").trim())
    .filter(Boolean);

  if (token && expectedTokens.includes(token.trim())) return true;
  return false;
}

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

async function markEvent(
  admin: ReturnType<typeof getAdminClient>,
  event: OutboxEvent,
  status: "sent" | "failed",
  lastError?: string | null
) {
  if (!admin) return;
  const { error } = await admin
    .from("outbox_events")
    .update(buildOutboxTransition({
      status,
      attempts: event.attempts ?? 0,
      maxAttempts: event.max_attempts,
      now: new Date(),
      lastError,
    }))
    .eq("id", event.id);

  if (error) throw error;
}

function normalizeWhatsappChatId(rawPhone: string | null | undefined) {
  const digits = String(rawPhone ?? "").replace(/\D/g, "");
  if (!digits) return null;
  const withCountryCode = digits.startsWith("244") ? digits : `244${digits.replace(/^0+/, "")}`;
  if (withCountryCode.length < 11 || withCountryCode.length > 15) return null;
  return `${withCountryCode}@c.us`;
}

function extractWahaMessageId(response: unknown) {
  if (!response || typeof response !== "object") return null;
  const record = response as Record<string, unknown>;
  const id = record.id;
  if (typeof id === "string") return id;
  if (id && typeof id === "object") {
    const idRecord = id as Record<string, unknown>;
    const serialized = idRecord._serialized ?? idRecord.serialized;
    if (typeof serialized === "string") return serialized;
    if (typeof idRecord.id === "string") return idRecord.id;
  }
  const key = record.key;
  if (key && typeof key === "object") {
    const keyRecord = key as Record<string, unknown>;
    if (typeof keyRecord.id === "string") return keyRecord.id;
  }
  return null;
}

async function getConnectedWahaProvider(
  admin: NonNullable<ReturnType<typeof getAdminClient>>,
  escolaId: string
) {
  const { data, error } = await admin
    .from("school_notification_providers")
    .select("session_name,status,daily_limit,is_active_transport")
    .eq("school_id", escolaId)
    .eq("provider_type", "whatsapp_waha")
    .maybeSingle();

  if (error) throw error;
  if (!data?.session_name) throw new Error("WAHA provider sem session_name");
  if (!data.is_active_transport) throw new Error("SCHOOL_WHATSAPP_TRANSPORT_INACTIVE");
  if (data.status !== "connected") throw new Error(`WAHA provider não conectado (${data.status || "sem status"})`);
  return data;
}

async function getConnectedWahaProviderV2(
  admin: NonNullable<ReturnType<typeof getAdminClient>>,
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
  admin: NonNullable<ReturnType<typeof getAdminClient>>,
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
  admin: NonNullable<ReturnType<typeof getAdminClient>>,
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
  admin: NonNullable<ReturnType<typeof getAdminClient>>,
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

async function processCommunicationOutbox(admin: NonNullable<ReturnType<typeof getAdminClient>>) {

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

async function sendWahaText(sessionName: string, chatId: string, text: string, id: string) {
  const baseUrl = (process.env.WAHA_BASE_URL ?? "").trim().replace(/\/$/, "");
  const apiKey = (process.env.WAHA_API_KEY ?? "").trim();
  if (!baseUrl || !apiKey) throw new Error("WAHA não configurado no servidor");
  const wahaMessageId = toWahaMessageId(id);

  const res = await fetch(`${baseUrl}/api/sendText`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Api-Key": apiKey,
    },
    body: JSON.stringify({
      session: sessionName,
      chatId,
      text,
      id: wahaMessageId,
      linkPreview: false,
    }),
    cache: "no-store",
  });

  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      body && typeof body === "object" && "message" in body
        ? String((body as { message?: unknown }).message)
        : `WAHA sendText falhou (${res.status})`;
    throw new Error(message);
  }

  return extractWahaMessageId(body) ?? wahaMessageId;
}

async function processWhatsappNotifications(admin: NonNullable<ReturnType<typeof getAdminClient>>) {
  // Claim atómico com pin de transporte: sem corrida entre workers e sem
  // reclamar escolas sem transporte activo.
  const { data: rows, error } = await (admin as any)
    .rpc("claim_outbox_notificacoes_whatsapp", { p_limit: 25 });
  if (error) throw error;

  const providerCache = new Map<string, Awaited<ReturnType<typeof getConnectedWahaProvider>>>();
  const results: Array<{ id: string; status: string; error?: string }> = [];

  for (const row of (rows || []) as NotificationOutboxRow[]) {
    const chatId = normalizeWhatsappChatId(row.destino);
    const text = String(row.mensagem ?? "").trim();
    const now = new Date().toISOString();
    const release = async (patch: Record<string, unknown>) => {
      await admin.from("outbox_notificacoes").update(patch).eq("id", row.id);
    };

    if (!chatId || !text) {
      const message = !chatId ? "Telefone WhatsApp inválido ou ausente" : "Mensagem WhatsApp vazia";
      await release({ status: "error", error_message: message, processed_at: now });
      results.push({ id: row.id, status: "error", error: message });
      continue;
    }

    try {
      if (row.transport === "whatsapp_meta") {
        const active = await resolveActiveTransport(admin as any, row.escola_id);
        const payload = (row.payload ?? {}) as Record<string, any>;
        const outcome = await dispatchSchoolMetaTemplate(admin as any, {
          schoolId: row.escola_id,
          credentialRevision: row.credential_revision ?? null,
          phone: row.destino,
          templateKey: typeof payload.template_key === "string" ? payload.template_key : null,
          variables: (payload.variables ?? {}) as Record<string, unknown>,
          recipientType: typeof payload.recipient_type === "string" ? payload.recipient_type : "encarregado",
          dailyLimit: active?.dailyLimit ?? 0,
          monthlyLimit: active?.monthlyLimit ?? 0,
        });
        if (outcome.kind === "accepted") {
          await release({
            status: "sent", mensagem_id: outcome.providerMessageId,
            dispatch_outcome: "accepted", error_message: null,
            processed_at: new Date().toISOString(), sent_at: new Date().toISOString(),
          });
          results.push({ id: row.id, status: "sent" });
        } else if (outcome.kind === "uncertain") {
          await release({ dispatch_outcome: "uncertain", error_message: outcome.errorCode });
          results.push({ id: row.id, status: "uncertain", error: outcome.errorCode });
        } else if (outcome.kind === "inactive" || outcome.retryable) {
          await release({ status: "pending", claimed_at: null, error_message: outcome.errorCode });
          results.push({ id: row.id, status: "skipped", error: outcome.errorCode });
        } else {
          await release({
            status: "error", dispatch_outcome: "not_sent",
            error_message: outcome.errorCode, processed_at: new Date().toISOString(),
          });
          results.push({ id: row.id, status: "error", error: outcome.errorCode });
        }
        continue;
      }

      if (!isWahaEnabled()) {
        await release({ status: "pending", claimed_at: null, error_message: "WAHA_DISABLED" });
        results.push({ id: row.id, status: "skipped", error: "WAHA_DISABLED" });
        continue;
      }
      let provider = providerCache.get(row.escola_id);
      if (!provider) {
        provider = await getConnectedWahaProvider(admin, row.escola_id);
        providerCache.set(row.escola_id, provider);
      }
      const messageId = await sendWahaText(provider.session_name, chatId, text, row.id);
      await release({
        status: "sent", mensagem_id: messageId, dispatch_outcome: "accepted",
        error_message: null, processed_at: new Date().toISOString(),
        sent_at: new Date().toISOString(),
      });
      results.push({ id: row.id, status: "sent" });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Transporte desactivado entretanto: devolve à fila, sem trocar.
      const waiting = message.includes("SCHOOL_WHATSAPP_TRANSPORT_INACTIVE");
      await release(waiting
        ? { status: "pending", claimed_at: null, error_message: message }
        : { status: "error", error_message: message, processed_at: new Date().toISOString() });
      results.push({ id: row.id, status: waiting ? "skipped" : "error", error: message });
    }
  }

  return results;
}

async function provisionStudent(admin: NonNullable<ReturnType<typeof getAdminClient>>, event: OutboxEvent) {
  const payload = (event.payload || {}) as Record<string, any>;
  const alunoId = payload.aluno_id as string | undefined;
  const canal = (payload.canal || "whatsapp") as string;
  if (canal !== "whatsapp" && canal !== "email") throw new Error("STUDENT_ACCESS_CHANNEL_INVALID");
  const actorUserId = payload.actor_user_id as string | undefined;
  const idempotencyKey = event.idempotency_key || payload.idempotency_key;

  if (!alunoId) {
    throw new Error("payload missing aluno_id");
  }

  const { data: aluno, error: alunoErr } = await admin
    .from("alunos")
    .select(
      "id, nome, email, encarregado_email, numero_processo, responsavel_nome, encarregado_nome, responsavel_contato, telefone_responsavel, encarregado_telefone, escola_id, profile_id, usuario_auth_id, codigo_ativacao"
    )
    .eq("id", alunoId)
    .maybeSingle();

  if (alunoErr) throw alunoErr;
  if (!aluno) throw new Error("aluno not found");

  const escolaId = aluno.escola_id as string;
  const { data: escola } = await admin
    .from("escolas")
    .select("nome")
    .eq("id", escolaId)
    .maybeSingle();
  const escolaNome = escola?.nome ?? "Escola";
  if (escolaId !== event.escola_id) throw new Error("STUDENT_ACCESS_EVENT_SCOPE_MISMATCH");
  if (payload.delivery_contract === 2) {
    const notificationId = payload.notification_id;
    if (typeof notificationId !== "string" || event.idempotency_key !== `student-access-delivery:${notificationId}`)
      throw new Error("STUDENT_ACCESS_NOTIFICATION_SCOPE_INVALID");
    const { data: notification, error: lookupError } = await admin.from("outbox_notificacoes")
      .select("id,status,payload,created_at")
      .eq("id",notificationId).eq("escola_id",escolaId).eq("aluno_id",aluno.id).eq("canal",canal).maybeSingle();
    if (lookupError || !notification || (notification.payload as any)?.delivery_contract !== 2)
      throw new Error("STUDENT_ACCESS_NOTIFICATION_SCOPE_INVALID");
    await deliverStudentAccessInvitation({
      notificationId,notificationStatus:notification.status,createdAt:notification.created_at,
      escolaId,escolaNome,canal,aluno,baseUrl:process.env.NEXT_PUBLIC_APP_URL || "https://app.klasse.ao",now:Date.now()
    },{
      prepare:()=>prepareStudentAccess(admin,escolaId,aluno.id),
      createToken:createActivationToken,
      sendEmail:sendMail,
      normalizePhone:normalizeWhatsappChatId,
      sendWhatsapp:async(chatId,text,id,structured)=>{
        const active=await resolveActiveTransport(admin as any,escolaId);
        if(!active)throw new Error("SCHOOL_WHATSAPP_TRANSPORT_INACTIVE");
        if(active.transport==="whatsapp_meta"){
          const outcome=await dispatchSchoolMetaTemplate(admin as any,{
            schoolId:escolaId,credentialRevision:active.credentialRevision,
            phone:chatId.replace(/@c\.us$/,""),
            templateKey:"student_access_activation",
            variables:{
              guardianName:structured?.guardianName||"encarregado",
              studentName:structured?.studentName||"",
              activationLink:structured?.link||"",
            },
            recipientType:"encarregado",
            dailyLimit:active.dailyLimit,monthlyLimit:active.monthlyLimit,
          });
          if(outcome.kind==="accepted")return outcome.providerMessageId;
          // Incerto ou recusado: o evento fica para reconciliação/retry do
          // contrato existente, nunca cai para WAHA.
          throw new Error(outcome.errorCode);
        }
        if(!isWahaEnabled())throw new Error("WAHA_DISABLED");
        const provider=await getConnectedWahaProvider(admin,escolaId);
        return sendWahaText(provider.session_name,chatId,text,id);
      },
      persist:async({providerId,sentAt,payload,destination})=>{
        const {data:updated,error:persistError}=await admin.from("outbox_notificacoes").update({
          status:"sent",mensagem_id:providerId,sent_at:sentAt,processed_at:sentAt,error_message:null,payload,destino:destination
        }).eq("id",notificationId).eq("escola_id",escolaId).eq("aluno_id",aluno.id).eq("canal",canal).eq("status","pending").select("id").maybeSingle();
        if(persistError||!updated) throw new Error("STUDENT_ACCESS_NOTIFICATION_PERSIST_FAILED");
      }
    });
    return;
  }
  const {login:loginDisplay}=await prepareStudentAccess(admin,escolaId,aluno.id);
  const telefone = aluno.responsavel_contato || aluno.telefone_responsavel || aluno.encarregado_telefone || null;
  const token = createActivationToken({
    escola_id: escolaId,
    escola_nome: escolaNome,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
  });
  const escolaSlug = escolaNome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://portal.klasse.ao").replace(/\/$/, "");
  const activationQuery = new URLSearchParams();
  if (aluno.codigo_ativacao) activationQuery.set("codigo", aluno.codigo_ativacao);
  if (token) activationQuery.set("token", token);
  if (escolaSlug) activationQuery.set("escola", escolaSlug);
  const activationLink = `${baseUrl}/ativar-acesso?${activationQuery.toString()}`;

  const { data: outboxRows,error: notificationError } = await admin
    .from("outbox_notificacoes")
    .select("id, request_id,payload")
    .eq("aluno_id", aluno.id)
    .eq("escola_id", escolaId)
    .eq("canal", canal)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(5);

  if(notificationError)throw notificationError;
  const mensagem = `📚 KLASSE - ${escolaNome}\nAcesso liberado para ${aluno.nome}\nLogin: ${loginDisplay}\nCódigo: ${aluno.codigo_ativacao || ""}\nAtive em: ${activationLink}`;

  for (const row of outboxRows || []) {
    if ((row.payload as any)?.delivery_contract === 2) continue;
    const {error: updateError} = await admin
      .from("outbox_notificacoes")
      .update({
        destino: canal === "whatsapp" ? telefone : aluno.email || aluno.encarregado_email || null,
        mensagem,
        payload: { login: loginDisplay, codigo: aluno.codigo_ativacao, aluno_nome: aluno.nome, canal },
      })
      .eq("id", row.id)
      .eq("escola_id", escolaId)
      .eq("aluno_id", aluno.id)
      .eq("canal", canal)
      .eq("status", "pending");
    if (updateError) throw updateError;
  }

  await admin.from("audit_logs").insert({
    escola_id: escolaId,
    portal: "secretaria",
    acao: "AUTH_PROVISION_USER",
    tabela: "alunos",
    entity: "alunos",
    entity_id: aluno.id,
    actor_id: actorUserId ?? null,
    user_id: actorUserId ?? null,
    details: {
      aluno_id: aluno.id,
      canal,
      idempotency_key: idempotencyKey,
      job_id: event.id,
      attempt: event.attempts,
      provider: "supabase_auth",
    },
  });
}

// Operational receipts are handled by the dedicated PostgreSQL pg_cron worker.
// Do not claim them here: one consumer/locking protocol owns new events.

async function sendExpedienteSummary(admin: NonNullable<ReturnType<typeof getAdminClient>>, event: OutboxEvent) {
  const closeId = event.payload?.close_id;
  const recipientId = event.payload?.recipient_id;
  if(typeof closeId!=="string"||typeof recipientId!=="string")throw new Error("invalid expediente email payload");
  const key="expediente-email:"+closeId+":"+recipientId;
  if(event.idempotency_key!==key||event.dedupe_key!==key)throw new Error("invalid expediente email dedupe");
  const [close, member, profile, config, school] = await Promise.all([
    admin.from("secretaria_expedientes").select("day_key,operation_count,business_count,human_count,system_count").eq("id",closeId).eq("escola_id",event.escola_id).maybeSingle(),
    admin.from("escola_users").select("papel").eq("escola_id",event.escola_id).eq("user_id",recipientId).eq("tenant_type","k12").in("papel",["admin","admin_escola","staff_admin","admin_financeiro","admin_secretaria","admin_secretario","diretor"]).maybeSingle(),
    admin.from("profiles").select("user_id").eq("user_id",recipientId).is("deleted_at",null).limit(1).maybeSingle(),
    admin.from("secretaria_expediente_config").select("email_summary").eq("escola_id",event.escola_id).maybeSingle(),
    admin.from("escolas").select("tenant_type").eq("id",event.escola_id).maybeSingle(),
  ]);
  if([close,member,profile,config,school].some(r=>r.error))throw new Error("expediente email context unavailable");
  if(!close.data||!member.data||!profile.data||!config.data?.email_summary||school.data?.tenant_type!=="k12")return;
  const {data,error}=await admin.auth.admin.getUserById(recipientId);
  if(error)throw new Error("expediente email identity unavailable");
  if(!data.user?.email||!data.user.email_confirmed_at)return;
  const row=close.data;
  const portal= ["admin_financeiro","admin_secretaria","admin_secretario"].includes(member.data.papel)?"operacoes":"admin";
  const link="https://app.klasse.ao/escola/"+encodeURIComponent(event.escola_id)+"/"+portal+"/fecho-diario?date="+encodeURIComponent(row.day_key);
  const text="Expediente de "+row.day_key+" concluído. Registos: "+row.operation_count+" (humanos: "+row.human_count+", automáticos: "+row.system_count+"). Registos de negócio distintos: "+row.business_count+". Consulte: "+link;
  const result=await sendMail({to:data.user.email,subject:"KLASSE · Fecho diário "+row.day_key,text,html:buildKlasseEmailHtml({title:"Fecho diário "+row.day_key,text,action:{label:"Consultar fecho diário",url:link}}),idempotencyKey:key});
  if(!result.ok)throw new Error("expediente email delivery failed");
}

// Registration owns a durable DB reservation. A timed-out GoTrue request is
// recovered using server-owned metadata, never by searching for a matching email.
async function provisionRegisteredStudent(admin: NonNullable<ReturnType<typeof getAdminClient>>, event: OutboxEvent) {
  const getContext = async () => {
    const {data,error}=await (admin as any).rpc("student_integrity_auth_context",{p_event_id:event.id});
    if(error||!data||data.escola_id!==event.escola_id||data.aluno_id!==event.payload?.aluno_id) throw new Error("AUTH_REQUEST_CONTEXT_INVALID");
    return data as {email:string;aluno_id:string;escola_id:string;nome:string;user_id:string|null;bound:boolean};
  };
  let context=await getContext();
  if(!context.user_id){
    const creation=await admin.auth.admin.createUser({
      email:context.email,email_confirm:true,
      user_metadata:{nome:context.nome},
      app_metadata:{student_integrity_event_id:event.id,student_integrity_aluno_id:context.aluno_id},
    });
    // Even a success response is insufficient without DB-side marker verification.
    context=await getContext();
    if(!context.user_id) throw new Error(creation.error?"AUTH_CREATE_PENDING_OR_CONFLICT":"AUTH_MARKER_NOT_VISIBLE");
  }
  const {data,error}=await (admin as any).rpc("student_integrity_auth_bind",{p_event_id:event.id,p_user_id:context.user_id});
  if(error||data?.ok!==true)throw new Error("AUTH_BIND_FAILED");
  const {error:metadataError}=await admin.auth.admin.updateUserById(context.user_id,{
    app_metadata:{student_integrity_event_id:event.id,student_integrity_aluno_id:context.aluno_id,role:"aluno",escola_id:context.escola_id},
  });
  if(metadataError)throw new Error("AUTH_METADATA_SYNC_FAILED");
}

async function sendManualTuitionConfirmation(admin: NonNullable<ReturnType<typeof getAdminClient>>, event: OutboxEvent) {
  const id=event.payload?.pagamento_id, student=event.payload?.aluno_id;
  if(typeof id!=="string"||typeof student!=="string")throw new Error("MANUAL_PAYMENT_CONTEXT_INVALID");
  const {data:payment,error}=await admin.from("pagamentos").select("id,aluno_id,mensalidade_id,status,meta,evidence_url")
    .eq("escola_id",event.escola_id).eq("id",id).eq("aluno_id",student).maybeSingle();
  if(error)throw new Error("MANUAL_PAYMENT_QUERY_FAILED");
  if(!payment||!payment.mensalidade_id||!payment.evidence_url||payment.status!=="settled"||payment.meta?.validacao?.aprovado!==true)return;
  const lot=typeof payment.meta?.lote_id==="string"?payment.meta.lote_id:null;
  if(lot){
    const {data:items,error:lotError}=await admin.from("pagamentos").select("status")
      .eq("escola_id",event.escola_id).eq("aluno_id",student).eq("meta->>lote_id",lot);
    if(lotError)throw new Error("MANUAL_PAYMENT_BATCH_QUERY_FAILED");
    if(!items?.length||items.some(item=>item.status!=="settled"))return;
  }
  const {data:aluno,error:studentError}=await admin.from("alunos").select("email,encarregado_email").eq("id",student).eq("escola_id",event.escola_id).maybeSingle();
  if(studentError)throw new Error("MANUAL_PAYMENT_STUDENT_QUERY_FAILED");
  const to=registeredPaymentEmail(aluno?.email,aluno?.encarregado_email);
  if(!to)return;
  const text="A escola confirmou o pagamento da propina no KLASSE. Consulte o estado e o recibo no Portal do Aluno: https://app.klasse.ao";
  const result=await sendMail({to,subject:"KLASSE · Pagamento de propina confirmado",text,html:buildKlasseEmailHtml({title:"Pagamento de propina confirmado",text:"A escola confirmou o pagamento da propina no KLASSE.\n\nConsulte o estado e o recibo no Portal do Aluno.",action:{label:"Abrir Portal do Aluno",url:"https://app.klasse.ao"}}),idempotencyKey:event.idempotency_key??event.id});
  if(!result.ok)throw new Error("MANUAL_PAYMENT_EMAIL_FAILED");
}

async function sendSaasBillingEmail(admin: NonNullable<ReturnType<typeof getAdminClient>>, event: OutboxEvent) {
  const context = await admin.rpc("saas_billing_email_context", { p_event: event.id });
  if (context.error) throw new Error("SAAS_BILLING_EMAIL_CONTEXT_FAILED");
  if (context.data?.skip === true) return;
  const c=context.data;
  if(!c || c.school_id!==event.escola_id || c.idempotency_key!==event.idempotency_key || typeof c.to!=="string") throw new Error("SAAS_BILLING_EMAIL_CONTEXT_INVALID");
  const copy=billingEmailCopy(c.kind,c.data);
  const link="https://app.klasse.ao/escola/"+encodeURIComponent(c.school_id)+"/admin/configuracoes/assinatura";
  const mail=await buildLifecycleReminderEmail({subject:"KLASSE · "+copy.title,title:copy.title,previewText:copy.preview,centroNome:c.school_name,organizationLabel:"Escola",message:copy.message,actionUrl:link,actionLabel:"Consultar assinatura"});
  const result=await sendMail({to:c.to,subject:mail.subject,html:mail.html,text:mail.text,idempotencyKey:c.idempotency_key});
  if(!result.ok)throw new Error("SAAS_BILLING_EMAIL_DELIVERY_FAILED");
}

async function sendGradeDeadlineDigestEmail(admin: NonNullable<ReturnType<typeof getAdminClient>>, event: OutboxEvent): Promise<void | "suppressed"> {
  // Payload académico estruturado (versionado): valida em runtime e
  // renderiza no renderer partilhado. Inválido = falha sem envio.
  // Payload sem kind académico é legado genérico e segue o caminho
  // antigo intacto — fila antiga não é reprocessada nem convertida.
  if (isAcademicEmailPayload(event.payload)) {
    const payload = parseAcademicEmailPayload(event.payload);
    if (!payload || payload.report.escolaId !== event.escola_id || !payload.recipientUserId) {
      throw new Error("ACADEMIC_EMAIL_PAYLOAD_INVALID");
    }
    // Gate, opt-in, vínculo, papel, suspensão e endereço actuais num
    // único contrato restrito à service_role. Erro técnico não autoriza enviar.
    const recipient = await admin.rpc("grade_deadline_email_recipient_allowed_v1", {
      p_escola_id: event.escola_id,
      p_user_id: payload.recipientUserId,
      p_professor_id: payload.audience === "professor" ? payload.professor!.professorId : null,
      p_audience: payload.audience,
      p_email: payload.to,
    });
    if (recipient.error || typeof recipient.data !== "boolean") {
      throw new Error("ACADEMIC_EMAIL_RECIPIENT_UNAVAILABLE");
    }
    if (!recipient.data) return "suppressed";
    const rendered = renderAcademicEmail(payload);
    const result = await sendMail({
      to: payload.to, subject: rendered.subject, text: rendered.text,
      html: rendered.html, idempotencyKey: event.idempotency_key ?? event.id,
    });
    if (!result.ok) throw new Error("GRADE_DEADLINE_DIGEST_EMAIL_FAILED");
    return;
  }
  const to=event.payload?.to, subject=event.payload?.subject, text=event.payload?.text;
  if(typeof to!=="string"||!to||typeof subject!=="string"||typeof text!=="string")throw new Error("GRADE_DEADLINE_DIGEST_CONTEXT_INVALID");
  const html=buildKlasseEmailHtml({title:subject.replace(/^KLASSE\s*[—·-]\s*/,""),text});
  const result=await sendMail({to,subject,text,html,idempotencyKey:event.idempotency_key??event.id});
  if(!result.ok)throw new Error("GRADE_DEADLINE_DIGEST_EMAIL_FAILED");
}

async function runOutboxWorker(req: Request) {
  if (!isAuthorizedJobRequest(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const admin = getAdminClient();
  if (!admin) {
    return NextResponse.json({ ok: false, error: "Server misconfigured" }, { status: 500 });
  }

  const processTopic = async (
    topic: string,
    handler: (event: OutboxEvent) => Promise<void | "suppressed">
  ) => {
    const { data: events, error } = await admin.rpc("claim_outbox_events", {
      p_topic: topic,
      p_limit: 25,
    });

    if (error) {
      throw new Error(`[${topic}] ${error.message}`);
    }

    const items = (events || []) as OutboxEvent[];
    const results = [] as Array<{ id: string; status: string; error?: string }>;

    for (const event of items) {
      let phase: "handler" | "persist" = "handler";
      try {
        const outcome = await handler(event);
        phase = "persist";
        if (outcome === "suppressed") {
          // Não classificar como entregue um e-mail que nunca saiu. O enum
          // só dispõe de dead como terminal sem envio; não haverá replay.
          const { error: suppressError } = await admin.from("outbox_events").update({
            status: "dead", processed_at: null, last_error: "ACADEMIC_EMAIL_SUPPRESSED",
            next_attempt_at: new Date().toISOString(), locked_at: null, locked_by: null,
          }).eq("id", event.id).eq("escola_id", event.escola_id);
          if (suppressError) throw suppressError;
          results.push({ id: event.id, status: "suppressed" });
          continue;
        }
        await markEvent(admin, event, "sent");
        results.push({ id: event.id, status: "sent" });
      } catch (err: unknown) {
        const message = "OUTBOX_ERROR:" + phase + ":" + outboxErrorCode(err);
        console.error("[outbox] processing failed", { eventId: event.id, phase, code: outboxErrorCode(err) });
        await markEvent(admin, event, "failed", message);
        results.push({ id: event.id, status: "failed", error: message });
      }
    }

    return results;
  };

  // Execução limitada a um tópico (schedule diário dos prazos de notas):
  // só o digest é processado — nenhum outro tópico/fila é tocado, para o
  // agendamento não disparar pendências antigas de outros fluxos.
  const topicParam = new URL(req.url).searchParams.get("topic");
  if (topicParam !== null) {
    if (topicParam !== "grade_deadline_digest_email") {
      return NextResponse.json({ ok: false, error: "topic_not_allowed" }, { status: 400 });
    }
    const gradeDeadlineEmailResults = await processTopic("grade_deadline_digest_email", event=>sendGradeDeadlineDigestEmail(admin,event));
    return NextResponse.json({
      ok: true,
      topic: topicParam,
      processed: gradeDeadlineEmailResults.length,
      sent: gradeDeadlineEmailResults.filter((r) => r.status === "sent").length,
      failed: gradeDeadlineEmailResults.filter((r) => r.status === "failed").length,
      suppressed: gradeDeadlineEmailResults.filter((r) => r.status === "suppressed").length,
      results: gradeDeadlineEmailResults,
    });
  }

  // Reuse the registered daily worker; never introduce a second billing-email scheduler.
  const queuedBillingReminders=await admin.rpc("saas_billing_queue_reminders");
  if(queuedBillingReminders.error)console.error("SAAS_BILLING_REMINDERS_QUEUE_FAILED",{code:queuedBillingReminders.error.code});
  const billingEmailResults=await processTopic("saas_billing_email",event=>sendSaasBillingEmail(admin,event));

  const authResults = await processTopic("auth_provision_student", (event) =>
    provisionStudent(admin, event)
  );
  const registrationAuthResults=await processTopic("auth_provision_student_registration",event=>provisionRegisteredStudent(admin,event));

  // Receipt-topic events are exclusively consumed by Supabase pg_cron.

  const whatsappResults = await processWhatsappNotifications(admin);
  const communicationWhatsappResults = await processCommunicationOutbox(admin);

  const expedienteEmailResults = await processTopic("secretaria_expediente_email", event => sendExpedienteSummary(admin,event));
  const tuitionEmailResults = await processTopic("financeiro_propina_validada_email", event=>sendManualTuitionConfirmation(admin,event));
  const gradeDeadlineEmailResults = await processTopic("grade_deadline_digest_email", event=>sendGradeDeadlineDigestEmail(admin,event));
  const results = [...billingEmailResults,...authResults,...registrationAuthResults,...expedienteEmailResults,...tuitionEmailResults,...gradeDeadlineEmailResults];
  return NextResponse.json({
    ok: !queuedBillingReminders.error,
    billingReminders: { queued: Number(queuedBillingReminders.data??0), ok: !queuedBillingReminders.error },
    processed: results.length + whatsappResults.length + communicationWhatsappResults.length,
    results,
    whatsapp: whatsappResults,
    communicationWhatsapp: communicationWhatsappResults,
  }, { status: queuedBillingReminders.error ? 503 : 200 });
}

export async function GET(req: Request) {
  return runOutboxWorker(req);
}

export async function POST(req: Request) {
  return runOutboxWorker(req);
}

