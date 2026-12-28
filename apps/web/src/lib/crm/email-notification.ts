import { createHash } from "node:crypto";
import { z } from "zod";
import { onboardingAdminPath } from "./school-links";

export const crmEmailKinds = ["message", "intake", "intake_correction", "document", "document_approved", "document_correction"] as const;
export type CrmEmailKind = typeof crmEmailKinds[number];
export type CrmEmailSide = "school" | "klasse";
const commonClaim = z.object({
  id: z.string().uuid(),
  recipient_side: z.enum(["school", "klasse"]),
  locked_by: z.string().uuid(),
  recipient_hash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  attempts: z.number().int().min(1).max(5),
  max_attempts: z.number().int().min(1).max(5),
  created_at: z.string(),
});
export const crmEmailClaim = z.union([
  commonClaim.extend({
    onboarding_id: z.string().uuid(),
    marketing_lead_id: z.null().optional(),
    kinds: z.array(z.enum(crmEmailKinds)).min(1).max(6),
  }),
  commonClaim.extend({
    onboarding_id: z.null(),
    marketing_lead_id: z.string().uuid(),
    kinds: z.tuple([z.literal("lead_received")]),
  }),
]);
export function crmRecipient(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && z.string().email().safeParse(email).success ? email : null;
}
export function crmRecipientHash(email: string): string {
  return createHash("sha256").update(email).digest("hex");
}
export function crmEmailKey(id: string) {
  return "crm-notification:" + id;
}
export function crmEmailContent(side: CrmEmailSide, kinds: CrmEmailKind[], requestId: string) {
  const descriptions: Record<CrmEmailKind, string> = {
    message: side === "school" ? "A equipa KLASSE enviou uma mensagem." : "A escola enviou uma mensagem.",
    intake: "A escola submeteu informações para validação.",
    intake_correction: "A equipa KLASSE solicitou uma correcção das informações.",
    document: "A escola submeteu um documento.",
    document_approved: "Um documento submetido foi validado.",
    document_correction: "Um documento submetido necessita de correcção.",
  };
  const unique = [...new Set(kinds)].sort() as CrmEmailKind[];
  const title = unique.length === 1 && unique[0] === "message"
    ? "Tem uma nova mensagem"
    : "Novidades no acompanhamento escolar";
  // No bearer tracking links, document names, submitted data or message bodies.
  return {
    subject: "KLASSE · " + title,
    title,
    previewText: title,
    centroNome: "",
    logoUrl: "https://klasse.ao/static/klasse-logo.png",
    message: [...unique.map(kind => descriptions[kind]), side === "school"
      ? "Consulte o link de acompanhamento que a equipa KLASSE já partilhou consigo."
      : "Consulte a ficha de implementação no Super Admin."].join("\n"),
    actionUrl: side === "klasse" ? "https://app.klasse.ao" + onboardingAdminPath(requestId) : null,
    actionLabel: "Consultar implementação",
    omitAction: side === "school",
  };
}

// Explicit opt-in for the production Cloudflare runtime. The new marker is
// intentionally not set by build/deploy; existing legacy flags cannot enable it.
// The expected database is supplied independently as a production-only runtime
// binding, never embedded in a binary shipped to homologation.
const CRM_PRODUCTION_APP = "https://app.klasse.ao";
const supabaseProjectOrigin = /^https:\/\/[a-z0-9]{20}\.supabase\.co$/;
type CrmEmailRuntimeEnv = Record<string, string | undefined>;
export function crmEmailDispatchConfig(env: CrmEmailRuntimeEnv, now = Date.now()) {
  if (env.CRM_EMAIL_RUNTIME !== "cloudflare-production" || env.CRM_EMAIL_NOTIFICATIONS_ENABLED !== "true") return null;
  const effectiveUrl = (env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/$/, "");
  const publicUrl = env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, "");
  const expectedDatabase = env.CRM_EMAIL_PRODUCTION_DB_URL?.trim().replace(/\/$/, "") ?? "";
  const appUrl = env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "");
  const start = env.CRM_EMAIL_ACTIVATED_AT ?? "";
  const activatedAt = Date.parse(start);
  const internalEmail = crmRecipient(env.CRM_NOTIFICATIONS_EMAIL);
  if (env.VERCEL_ENV || appUrl !== CRM_PRODUCTION_APP || !supabaseProjectOrigin.test(expectedDatabase) || effectiveUrl !== expectedDatabase || (publicUrl && publicUrl !== expectedDatabase) || !internalEmail?.endsWith("@klasse.ao") || !env.RESEND_API_KEY?.trim() || !env.SUPABASE_SERVICE_ROLE_KEY?.trim() || !Number.isFinite(activatedAt) || activatedAt > now || new Date(activatedAt).toISOString() !== start) {
    throw new Error("CRM_EMAIL_CONFIGURATION_REQUIRED");
  }
  return { internalEmail, activatedAt };
}

export function crmEmailWithinDispatchWindow(createdAt: string, activatedAt: number, now = Date.now()) {
  const created = Date.parse(createdAt);
  if (!Number.isFinite(created) || created < activatedAt || created > now) return "CRM_EMAIL_BEFORE_ACTIVATION";
  if (now - created > 20 * 60 * 60 * 1000) return "CRM_EMAIL_RETRY_WINDOW_EXPIRED";
  return null;
}

export function crmCommercialEmailContent(side: CrmEmailSide): ReturnType<typeof crmEmailContent> {
  const school = side === "school";
  const title = school ? "Recebemos o seu pedido" : "Novo pedido comercial";
  return {
    subject: "KLASSE · " + title,
    title, previewText: title, centroNome: "",
    logoUrl: "https://klasse.ao/static/klasse-logo.png",
    message: school
      ? "Obrigado pelo seu interesse no KLASSE. Recebemos o seu pedido. A nossa equipa entrará em contacto para dar seguimento."
      : "Foi recebido um novo pedido de demonstração ou diagnóstico no CRM. Consulte a ficha comercial para dar seguimento.",
    actionUrl: school ? null : "https://app.klasse.ao/super-admin/analise/comercial",
    actionLabel: "Consultar CRM",
    omitAction: school,
  };
}
