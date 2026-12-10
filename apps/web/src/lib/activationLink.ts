import crypto from "crypto";

export type ActivationTokenPayload = {
  escola_id: string;
  escola_nome: string;
  exp: number;
  v?: string;
  delivery_id?: string;
  aluno_id?: string;
  purpose?: 'student_invitation';
};

const TOKEN_VERSION = "v1";

function base64UrlEncode(input: string | Buffer) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(input: string) {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=");
  return Buffer.from(padded, "base64").toString("utf-8");
}

function resolveActivationSecret() {
  return (
    process.env.ACTIVATION_LINK_SECRET ||
    process.env.AUTH_ADMIN_JOB_TOKEN ||
    process.env.OUTBOX_JOB_TOKEN ||
    process.env.CRON_SECRET ||
    ""
  ).trim();
}

export function createActivationToken(payload: ActivationTokenPayload, recipient?: string) {
  const secret = resolveActivationSecret();
  if (!secret) return null;
  const recipient_binding = recipient === undefined ? undefined : crypto.createHmac("sha256", secret).update(JSON.stringify(["student-recipient",payload.delivery_id,recipient])).digest("hex");
  const body = { ...payload, v: TOKEN_VERSION, ...(recipient_binding ? {recipient_binding} : {}) };
  const encoded = base64UrlEncode(JSON.stringify(body));
  const signature = base64UrlEncode(crypto.createHmac("sha256", secret).update(encoded).digest());
  return `${encoded}.${signature}`;
}

export function verifyActivationToken(token: string): ActivationTokenPayload | null {
  const secret = resolveActivationSecret();
  if (!secret) return null;
  if (token.length > 4096) return null;
  const [encoded, signature, extra] = token.split(".");
  if (!encoded || !signature || extra !== undefined) return null;
  const expected = base64UrlEncode(crypto.createHmac("sha256", secret).update(encoded).digest());
  const expectedBytes = Buffer.from(expected);
  const actualBytes = Buffer.from(signature);
  if (expectedBytes.length !== actualBytes.length || !crypto.timingSafeEqual(expectedBytes, actualBytes)) return null;
  try {
    const payload = JSON.parse(base64UrlDecode(encoded)) as ActivationTokenPayload;
    if (payload.v && payload.v !== TOKEN_VERSION) return null;
    if (!payload.escola_nome || !payload.escola_id || !Number.isFinite(payload.exp)) return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}
