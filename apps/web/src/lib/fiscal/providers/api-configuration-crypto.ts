/** Server-side envelope. No provider request is made by configuration. */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const apiConfigurationKey = (value: string | undefined): Buffer | null => {
  if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  const key = Buffer.from(value, "base64url");
  return key.length === 32 && key.toString("base64url") === value ? key : null;
};

type Scope = { school: string; provider: string; baseUrl: string; companyReference: string };
const associatedData = ({ school, provider, baseUrl, companyReference }: Scope) =>
  Buffer.from(JSON.stringify(["fiscal-api-configuration-v1", school, provider, "production", baseUrl, companyReference]));

export function sealFiscalApiKey(key: Buffer, scope: Scope, secret: string): string {
  if (key.length !== 32 || !secret.trim() || secret.length > 4096) throw new Error("Invalid credential");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(associatedData(scope));
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return ["v1", nonce.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

// Used by the future reviewed adapter only; no API returns the decrypted value.
export function openFiscalApiKey(key: Buffer, scope: Scope, envelope: string): string {
  const [version, iv, payload, extra] = envelope.split(".");
  if (version !== "v1" || !iv || !payload || extra !== undefined) throw new Error("Invalid credential envelope");
  const nonce = Buffer.from(iv, "base64url");
  const data = Buffer.from(payload, "base64url");
  if (nonce.length !== 12 || data.length <= 16) throw new Error("Invalid credential envelope");
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAAD(associatedData(scope));
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]).toString("utf8");
}

export function normalizeFiscalApiUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.port ||
      !url.hostname.includes(".") || url.hostname.endsWith(".") || /^(?:\d+\.)+\d+$/.test(url.hostname) ||
      /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(url.hostname)) return null;
    return url.href.replace(/\/$/, "");
  } catch { return null; }
}
