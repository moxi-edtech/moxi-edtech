import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// One sealed credential per school, provider, account and sender. Moving it anywhere else fails to open.
type Scope = { school: string; provider: string; account: string; sender: string };
const aad = (s: Scope) => Buffer.from(JSON.stringify(["school-sms-provider-v1", s.school, s.provider, s.account, s.sender]));

export function smsProviderKey(value = process.env.KLASSE_SMS_PROVIDER_KEY_V1) {
  if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  const key = Buffer.from(value, "base64url");
  return key.length === 32 && key.toString("base64url") === value ? key : null;
}
export function sealSmsSecret(key: Buffer, scope: Scope, secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(scope));
  return ["v1", iv.toString("base64url"), Buffer.concat([cipher.update(secret, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url")].join(".");
}
export function openSmsSecret(key: Buffer, scope: Scope, sealed: string) {
  const [version, iv, payload, extra] = sealed.split(".");
  const bytes = Buffer.from(payload ?? "", "base64url");
  if (version !== "v1" || extra !== undefined || bytes.length <= 16) throw new Error("SMS_SECRET_INVALID");
  const cipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  cipher.setAAD(aad(scope));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([cipher.update(bytes.subarray(0, -16)), cipher.final()]).toString("utf8");
}
