// Reset de senha via WhatsApp Flow (numero KLASSE ...9106).
//
// Seguranca (decisao David 2026-12-24, "E seguro?"):
// - O Flow NUNCA recolhe nem mostra senha (actual ou nova). So confirma
//   intencao; a nova senha e definida na pagina KLASSE via link assinado
//   de uso unico com validade de minutos. Senha nao transita pela Meta.
// - Reset so quando o telefone esta ligado a EXACTAMENTE uma conta e nao
//   aparece como contacto de encarregado de alunos (caso partilhado
//   Albino/Mario/Ricardo Gaspar). Ambiguo/ausente = recusa generica,
//   identica em todos os casos (sem enumeracao de contas).
// - Token guardado so como hash SHA-256, uso unico atomico na RPC,
//   rate limit por telefone/conta/IP na RPC, sessoes revogadas e aviso
//   por e-mail apos reset, audit log sem segredos.
// - Fail-closed: sem todas as envs, nenhum endpoint actua.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { normalizeAngolaWhatsappPhone, whatsappCloudConfig, isWhatsappCloudReady } from "./whatsapp-cloud";

export type WhatsappResetEnv = Record<string, string | undefined>;

export function whatsappResetConfig(env: WhatsappResetEnv = process.env) {
  return {
    enabled: env.WHATSAPP_RESET_ENABLED === "true",
    flowId: (env.WHATSAPP_RESET_FLOW_ID ?? "").trim(),
    appSecret: (env.WHATSAPP_META_APP_SECRET ?? "").trim(),
    verifyToken: (env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? "").trim(),
    signingSecret: (env.WHATSAPP_RESET_SIGNING_SECRET ?? "").trim(),
    flowPrivateKeyPem: (env.WHATSAPP_FLOW_PRIVATE_KEY_PEM ?? "").replace(/\\n/g, "\n").trim(),
    appOrigin: (env.NEXT_PUBLIC_APP_URL ?? env.APP_ORIGIN ?? "").trim().replace(/\/$/, ""),
  };
}

export function isWhatsappResetReady(env: WhatsappResetEnv = process.env): boolean {
  const c = whatsappResetConfig(env);
  return (
    c.enabled &&
    isWhatsappCloudReady(env) &&
    /^\d+$/.test(c.flowId) &&
    c.appSecret.length >= 16 &&
    c.verifyToken.length >= 16 &&
    c.signingSecret.length >= 32 &&
    c.flowPrivateKeyPem.includes("PRIVATE KEY") &&
    /^https:\/\//.test(c.appOrigin)
  );
}

export const GENERIC_RESET_REPLY =
  "Se este número estiver ligado a uma conta KLASSE, vais receber os passos para redefinir a senha. Se não receberes, usa a recuperação por e-mail ou fala com a secretaria da tua escola.";

export function isResetIntent(text: string | null | undefined): boolean {
  const t = String(text ?? "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return ["senha", "reset", "redefinir senha", "esqueci a senha", "esqueci senha", "recuperar senha"].includes(t);
}

// --- flow_token: liga Flow ao telefone+conta validados no webhook ---
export type FlowBinding = { phone: string; accountId: string; exp: number; nonce: string };

export function mintFlowToken(binding: Omit<FlowBinding, "nonce">, secret: string): string {
  const payload: FlowBinding = { ...binding, nonce: randomBytes(12).toString("base64url") };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyFlowToken(token: string, secret: string, now = Date.now()): FlowBinding | null {
  const [body, sig] = String(token ?? "").split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", secret).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as FlowBinding;
    if (!normalizeAngolaWhatsappPhone(p.phone) || !p.accountId || p.exp <= now) return null;
    return p;
  } catch { return null; }
}

// --- token do link: segredo so no link; BD guarda hash ---
export function mintResetToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashResetToken(token) };
}
export function hashResetToken(token: string): string {
  return createHash("sha256").update(String(token)).digest("hex");
}

// --- assinatura webhook / Flow endpoint (Meta) ---
export function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith("sha256=") || !appSecret) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  const got = Buffer.from(header.slice(7), "hex");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

// --- decisao de elegibilidade (pura, testavel) ---
export type PhoneResolution = { accountIds: string[]; guardianContact: boolean };
export function resetEligible(r: PhoneResolution): string | null {
  if (r.guardianContact) return null;
  const unique = [...new Set(r.accountIds.filter(Boolean))];
  return unique.length === 1 ? unique[0] : null;
}

// --- payloads Cloud API ---
export function buildFlowMessagePayload(input: { to: string; flowId: string; flowToken: string }) {
  const to = normalizeAngolaWhatsappPhone(input.to);
  if (!to) throw new Error("WHATSAPP_PHONE_INVALID");
  return {
    messaging_product: "whatsapp", recipient_type: "individual", to,
    type: "interactive",
    interactive: {
      type: "flow",
      body: { text: "Redefinir a senha da tua conta KLASSE." },
      action: { name: "flow", parameters: {
        flow_message_version: "3", flow_token: input.flowToken, flow_id: input.flowId,
        flow_cta: "Redefinir senha", flow_action: "data_exchange",
      } },
    },
  };
}

export function buildResetLinkMessage(link: string): string {
  return `Abre este link para definires uma nova senha KLASSE (válido 10 minutos, uso único): ${link}\nSe não pediste isto, ignora esta mensagem.`;
}

export async function sendWhatsappPayload(payload: unknown, env: WhatsappResetEnv = process.env, fetchImpl = globalThis.fetch) {
  if (!isWhatsappResetReady(env)) return { ok: true as const, skipped: "disabled" as const };
  const c = whatsappCloudConfig(env);
  const res = await fetchImpl(`https://graph.facebook.com/${c.apiVersion}/${c.phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`WHATSAPP_RESET_SEND_FAILED:${res.status}`);
  return { ok: true as const, skipped: null };
}
