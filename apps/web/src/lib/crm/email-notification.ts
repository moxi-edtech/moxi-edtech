import { createHash } from "node:crypto";
import { z } from "zod";
import { onboardingAdminPath } from "./school-links";

export const crmEmailKinds = ["message", "intake", "intake_correction", "document", "document_approved", "document_correction"] as const;
export type CrmEmailKind = typeof crmEmailKinds[number];
export type CrmEmailSide = "school" | "klasse";
export const crmEmailClaim = z.object({
  id: z.string().uuid(),
  onboarding_id: z.string().uuid(),
  recipient_side: z.enum(["school", "klasse"]),
  kinds: z.array(z.enum(crmEmailKinds)).min(1).max(6),
  locked_by: z.string().uuid(),
  recipient_hash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  attempts: z.number().int().min(1).max(5),
  max_attempts: z.number().int().min(1).max(5),
  created_at: z.string(),
});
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
