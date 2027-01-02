import {
  openSchoolMetaToken, schoolMetaKey, sendSchoolMetaTemplate,
  type SchoolMetaSendResult, type SchoolMetaTemplate,
} from "@/lib/server/school-whatsapp-meta";
import { normalizeWhatsappPhone } from "@/lib/server/whatsappUtility";

// Transporte WhatsApp da escola: WAHA ou WhatsApp Business (Meta), nunca os
// dois activos, nunca a conta institucional KLASSE como credencial escolar.
// A resolução é do servidor e a mensagem fixa escola+transporte+revisão da
// credencial no enqueue; aqui só se despacha exactamente o que foi fixado.

export type SchoolWhatsappTransport = "whatsapp_waha" | "whatsapp_meta";

export type ActiveTransport = {
  transport: SchoolWhatsappTransport;
  credentialRevision: number | null;
  sessionName: string | null;
  providerStatus: string;
  dailyLimit: number;
  monthlyLimit: number;
};

type Admin = {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  from: (table: string) => any;
};

export async function resolveActiveTransport(
  admin: Admin, schoolId: string,
): Promise<ActiveTransport | null> {
  const { data, error } = await admin.rpc("school_whatsapp_active_transport", { p_school: schoolId });
  if (error || !Array.isArray(data) || data.length === 0) return null;
  const row = data[0] as Record<string, unknown>;
  if (row.transport !== "whatsapp_waha" && row.transport !== "whatsapp_meta") return null;
  return {
    transport: row.transport,
    credentialRevision: typeof row.credential_revision === "number" ? row.credential_revision : null,
    sessionName: typeof row.session_name === "string" ? row.session_name : null,
    providerStatus: String(row.provider_status ?? ""),
    dailyLimit: Number(row.daily_limit ?? 0),
    monthlyLimit: Number(row.monthly_limit ?? 0),
  };
}

export const institutionalPhoneId = (phoneId: string) =>
  Boolean(process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID)
  && phoneId === process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;

export type MetaDispatchOutcome =
  | { kind: "accepted"; providerMessageId: string }
  | { kind: "not_sent"; errorCode: string; refused?: boolean; retryable?: boolean }
  | { kind: "uncertain"; errorCode: string }
  /** Transporte desactivado depois do pin: aguardar, sem trocar de transporte. */
  | { kind: "inactive"; errorCode: string };

/**
 * Consentimento: opt-out registado bloqueia sempre. Destinatário manual sem
 * opt-in registado não recebe por Meta; encarregado/aluno/professor da
 * própria escola (validado no enqueue) tem relação escolar como base.
 */
async function consentAllows(
  admin: Admin, schoolId: string, phone: string, recipientType: string | null,
): Promise<boolean> {
  const { data, error } = await admin
    .from("notification_contacts")
    .select("whatsapp_opt_in")
    .eq("school_id", schoolId)
    .eq("phone_e164", `+${phone}`);
  if (error) return false; // sem prova de consentimento, não envia
  const rows = (data ?? []) as Array<{ whatsapp_opt_in: boolean }>;
  if (rows.some((row) => row.whatsapp_opt_in === false)) return false;
  if (rows.some((row) => row.whatsapp_opt_in === true)) return true;
  return recipientType !== "manual" && recipientType !== "other";
}

async function quotaAllows(
  admin: Admin, schoolId: string, dailyLimit: number, monthlyLimit: number,
): Promise<boolean> {
  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const countSince = async (from: Date) => {
    const { count, error } = await admin
      .from("communication_outbox")
      .select("id", { count: "exact", head: true })
      .eq("school_id", schoolId)
      .eq("transport", "whatsapp_meta")
      .in("status", ["sent", "delivered", "read"])
      .gte("sent_at", from.toISOString());
    if (error) return Number.POSITIVE_INFINITY;
    return count ?? 0;
  };
  if (dailyLimit > 0 && (await countSince(dayStart)) >= dailyLimit) return false;
  if (monthlyLimit > 0 && (await countSince(monthStart)) >= monthlyLimit) return false;
  return true;
}

/**
 * Despacha um modelo Utility aprovado da conta da escola para uma mensagem
 * já fixada (escola+revisão). Revisão divergente, modelo não aprovado,
 * parâmetro em falta ou texto livre: não envia e nunca cai para WAHA.
 */
export async function dispatchSchoolMetaTemplate(admin: Admin, input: {
  schoolId: string;
  credentialRevision: number | null;
  phone: string | null | undefined;
  templateKey: string | null | undefined;
  variables: Record<string, unknown> | null | undefined;
  recipientType: string | null;
  dailyLimit: number;
  monthlyLimit: number;
}, fetchImpl: typeof fetch = fetch): Promise<MetaDispatchOutcome> {
  const phone = normalizeWhatsappPhone(input.phone);
  if (!phone) return { kind: "not_sent", errorCode: "META_RECIPIENT_INVALID" };
  if (!input.templateKey) return { kind: "not_sent", errorCode: "META_TEMPLATE_REQUIRED" };
  if (!input.credentialRevision) return { kind: "not_sent", errorCode: "META_REVISION_MISSING" };

  const key = schoolMetaKey(process.env.SCHOOL_WHATSAPP_META_KEY_V1);
  if (!key) return { kind: "inactive", errorCode: "META_KEY_UNAVAILABLE" };

  const { data: context, error } = await admin.rpc(
    "school_whatsapp_meta_dispatch_context_v1",
    { p_school: input.schoolId, p_revision: input.credentialRevision });
  if (error) return { kind: "inactive", errorCode: "META_CONTEXT_UNAVAILABLE" };
  if (!context) return { kind: "not_sent", errorCode: "META_CREDENTIAL_ROTATED" };
  const ctx = context as {
    accountId: string; phoneId: string; sealedToken: string;
    revision: number; active: boolean; approvedUtilityTemplates: SchoolMetaTemplate[];
  };
  if (ctx.revision !== input.credentialRevision) {
    return { kind: "not_sent", errorCode: "META_CREDENTIAL_ROTATED" };
  }
  if (!ctx.active) return { kind: "inactive", errorCode: "META_TRANSPORT_INACTIVE" };
  if (institutionalPhoneId(ctx.phoneId)) {
    return { kind: "not_sent", errorCode: "META_INSTITUTIONAL_NUMBER_REFUSED", refused: true };
  }

  // Modelo interno -> modelo Meta com o mesmo nome, parâmetros na ordem de
  // required_variables. Só modelos Utility aprovados na prova da revisão.
  const { data: template, error: templateError } = await admin
    .from("communication_templates")
    .select("key,required_variables,active")
    .eq("key", input.templateKey)
    .maybeSingle();
  if (templateError || !template?.active) {
    return { kind: "not_sent", errorCode: "META_TEMPLATE_NOT_FOUND" };
  }
  const approved = (ctx.approvedUtilityTemplates ?? []).find(
    (t) => t.name === input.templateKey && t.status === "APPROVED" && t.category === "UTILITY");
  if (!approved) return { kind: "not_sent", errorCode: "META_TEMPLATE_NOT_APPROVED" };

  const variables = input.variables ?? {};
  const parameters: string[] = [];
  for (const name of (template.required_variables ?? []) as string[]) {
    const value = variables[name];
    if (typeof value !== "string" || !value.trim()) {
      return { kind: "not_sent", errorCode: "META_TEMPLATE_PARAMS_MISSING" };
    }
    parameters.push(value.trim());
  }

  if (!(await consentAllows(admin, input.schoolId, phone, input.recipientType))) {
    return { kind: "not_sent", errorCode: "META_CONSENT_MISSING" };
  }
  if (!(await quotaAllows(admin, input.schoolId, input.dailyLimit, input.monthlyLimit))) {
    return { kind: "not_sent", errorCode: "META_QUOTA_EXCEEDED", retryable: true };
  }

  let token: string;
  try {
    token = openSchoolMetaToken(
      key, { school: input.schoolId, accountId: ctx.accountId, phoneId: ctx.phoneId },
      ctx.sealedToken);
  } catch {
    return { kind: "not_sent", errorCode: "META_CREDENTIAL_UNREADABLE", refused: true };
  }

  const result: SchoolMetaSendResult = await sendSchoolMetaTemplate({
    scope: { school: input.schoolId, accountId: ctx.accountId, phoneId: ctx.phoneId },
    token, toPhone: phone,
    templateName: approved.name, language: approved.language, parameters,
  }, fetchImpl);
  return result;
}
