// Reset de senha via WhatsApp Flow (numero KLASSE ...9106). v2 E01-E06.
// - Flow NUNCA recolhe/mostra senha; nova senha na pagina KLASSE via link
//   com token no FRAGMENTO (#t=), uso unico, 10 min. Senha nao transita Meta.
// - So telefone VERIFICADO (klasse_verified_phones ou auth phone confirmado),
//   conta elegivel revalidada na emissao e no consumo, privilegiados fora,
//   numero partilhado recusado. Recusa generica identica (sem enumeracao).
// - flow_token OPACO (sem PII): segredo aleatorio, BD guarda so hash,
//   uso unico atomico. Token do link idem. Nada disto em logs.
// - Fail-closed: sem todas as envs + origem exacta, nenhum endpoint actua.
import { createHash, randomBytes } from "node:crypto";
import { normalizeAngolaWhatsappPhone, whatsappCloudConfig, isWhatsappCloudReady } from "./whatsapp-cloud";
import { createHmac, timingSafeEqual } from "node:crypto";

export type WhatsappResetEnv = Record<string, string | undefined>;

// E03: origem HTTPS exacta. Sem wildcard, sem http, sem subdominio extra.
export const KLASSE_APP_ORIGIN = "https://app.klasse.ao";

export function whatsappResetConfig(env: WhatsappResetEnv = process.env) {
  return {
    enabled: env.WHATSAPP_RESET_ENABLED === "true",
    flowId: (env.WHATSAPP_RESET_FLOW_ID ?? "").trim(),
    appSecret: (env.WHATSAPP_META_APP_SECRET ?? "").trim(),
    verifyToken: (env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? "").trim(),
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
    c.flowPrivateKeyPem.includes("PRIVATE KEY") &&
    c.appOrigin === KLASSE_APP_ORIGIN
  );
}

export const GENERIC_RESET_REPLY =
  "Se este número estiver ligado à tua conta KLASSE, vais receber um link. Também podes recuperar o acesso por e-mail.";

export function isResetIntent(text: string | null | undefined): boolean {
  const t = String(text ?? "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return ["senha", "reset", "redefinir senha", "esqueci a senha", "esqueci senha", "recuperar senha", "recuperar acesso", "redefinir palavra-passe", "esqueci a palavra-passe", "recuperar palavra-passe"].includes(t);
}

// --- segredos opacos (flow_token e token do link): BD so hash SHA-256 ---
export function mintOpaqueToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashOpaqueToken(token) };
}
export function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(String(token)).digest("hex");
}

// --- assinatura webhook / Flow endpoint (Meta) ---
export function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith("sha256=") || !appSecret) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  const got = Buffer.from(header.slice(7), "hex");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

// E02: IP confiavel = cf-connecting-ip (posto pela Cloudflare, nao
// falsificavel pelo cliente atras dela). X-Forwarded-For NUNCA: e spoofavel.
export function trustedClientIp(headers: Headers): string {
  const ip = (headers.get("cf-connecting-ip") ?? "").trim();
  return /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : "unknown";
}

// E03: headers anti-exposicao em todas as respostas desta feature.
export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
} as const;

// --- payloads Cloud API ---
export function buildFlowMessagePayload(input: { to: string; flowId: string; flowToken: string }) {
  const to = normalizeAngolaWhatsappPhone(input.to);
  if (!to) throw new Error("WHATSAPP_PHONE_INVALID");
  return {
    messaging_product: "whatsapp", recipient_type: "individual", to,
    type: "interactive",
    interactive: {
      type: "flow",
      body: { text: "Recupera o acesso à tua conta KLASSE." },
      action: { name: "flow", parameters: {
        flow_message_version: "3", flow_token: input.flowToken, flow_id: input.flowId,
        flow_cta: "Recuperar acesso", flow_action: "data_exchange",
      } },
    },
  };
}

export function buildResetLink(appOrigin: string, token: string): string {
  // Token no fragmento: nao vai para servidor, logs nem referer.
  return `${appOrigin}/redefinir-senha#t=${token}`;
}

export function buildResetLinkMessage(link: string): string {
  return `Escolhe uma nova senha: ${link}\nO link é válido por 10 minutos e só pode ser usado uma vez. Se não fizeste o pedido, ignora esta mensagem.`;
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
