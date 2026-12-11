import { createHmac, timingSafeEqual } from "node:crypto";

export const ADMISSION_PRINT_COOKIE = "klasse_admission_print";
export const ADMISSION_PRINT_TTL = 300;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Scope = { escolaId: string; alunoId: string; docId: string };
type Grant = Scope & { exp: number };

function key() {
  // Domain-separated key derivation; prefer a dedicated secret when provisioned.
  const secret = (process.env.ADMISSION_PRINT_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  return Buffer.byteLength(secret) >= 32
    ? createHmac("sha256", secret).update("klasse:admission-print:key:v1").digest()
    : null;
}
function validScope(value: Scope) {
  return [value.escolaId, value.alunoId, value.docId].every(v => typeof v === "string" && uuid.test(v));
}
function sign(secret: Buffer, encoded: string) {
  return createHmac("sha256", secret).update("klasse:admission-print:grant:v1:" + encoded).digest();
}
export function createAdmissionPrintGrant(scope: Scope, now = Math.floor(Date.now()/1000)) {
  const secret = key();
  if (!secret || !validScope(scope)) return null;
  const encoded = Buffer.from(JSON.stringify({ ...scope, exp: now + ADMISSION_PRINT_TTL })).toString("base64url");
  return encoded + "." + sign(secret, encoded).toString("hex");
}
export function verifyAdmissionPrintGrant(token: string | undefined, docId: string, now = Math.floor(Date.now()/1000)): Grant | null {
  const secret = key();
  if (!secret || !token || token.length > 512 || !uuid.test(docId) || !/^[A-Za-z0-9_-]+\.[0-9a-f]{64}$/.test(token)) return null;
  const [encoded, signature] = token.split(".");
  if (!timingSafeEqual(Buffer.from(signature, "hex"), sign(secret, encoded))) return null;
  try {
    const value = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Grant;
    if (!value || !validScope(value) || value.docId !== docId || !Number.isSafeInteger(value.exp) || value.exp <= now || value.exp > now + ADMISSION_PRINT_TTL) return null;
    return value;
  } catch { return null; }
}
