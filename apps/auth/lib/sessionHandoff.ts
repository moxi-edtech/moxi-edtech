import crypto from "node:crypto";
import { readEnv } from "./env";

type SessionHandoffPayload = {
  access_token: string;
  refresh_token: string;
  destination: string;
  exp: number;
};

function getSessionHandoffSecret() {
  return readEnv(
    process.env.KLASSE_SESSION_HANDOFF_SECRET,
    process.env.KLASSE_CONTEXT_COOKIE_SECRET,
    process.env.AUTH_CONTEXT_COOKIE_SECRET,
    process.env.CRON_SECRET,
    "dev-only-session-handoff-secret"
  );
}

function toBase64Url(value: Buffer) {
  return value
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function createSessionHandoffPayload(input: {
  accessToken: string;
  refreshToken: string;
  destination: string;
  ttlSeconds?: number;
}) {
  const iv = crypto.randomBytes(12);
  const key = crypto.createHash("sha256").update(getSessionHandoffSecret()).digest();
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const payload: SessionHandoffPayload = {
    access_token: input.accessToken,
    refresh_token: input.refreshToken,
    destination: input.destination,
    exp: Math.floor(Date.now() / 1000) + (input.ttlSeconds ?? 60),
  };

  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(payload), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return [toBase64Url(iv), toBase64Url(tag), toBase64Url(encrypted)].join(".");
}

export function shouldUseSessionHandoff(destination: string, expectedBase: string) {
  try {
    const destinationUrl = new URL(destination);
    const expectedUrl = new URL(expectedBase);
    return destinationUrl.origin === expectedUrl.origin;
  } catch {
    return false;
  }
}

/** Handoff only to the canonical K12 recovery page, never a requested return
 * target. The existing App handoff installs the authenticated session cookie;
 * rotation remains enforced by the shared middleware on every protected path.
 */
export function buildPasswordRotationHandoffUrl(input: {
  productBase: string;
  recoveryPath: string;
  accessToken?: string;
  refreshToken?: string;
}): string | null {
  if (!input.accessToken || !input.refreshToken || input.recoveryPath !== "/reset-password") {
    return null;
  }
  try {
    const base = new URL(input.productBase);
    if (!["http:", "https:"].includes(base.protocol) || base.username || base.password) return null;
    const destination = new URL(input.recoveryPath, base);
    if (!shouldUseSessionHandoff(destination.toString(), base.toString())) return null;
    const handoff = new URL("/api/auth/handoff", base);
    handoff.searchParams.set("payload", createSessionHandoffPayload({
      accessToken: input.accessToken,
      refreshToken: input.refreshToken,
      destination: destination.toString(),
    }));
    return handoff.toString();
  } catch {
    return null;
  }
}

/** Global profiles have no school selection to install the App-side session.
 * Use the same encrypted, expiring transfer as ordinary tenant selection.
 * Only a canonical same-origin Super Admin page is eligible; never transport
 * tokens to an external host or to an arbitrary return target.
 */
export function buildGlobalAdminSessionHandoffUrl(input: {
  productBase: string;
  destination: string;
  accessToken?: string;
  refreshToken?: string;
}): string | null {
  if (!input.accessToken || !input.refreshToken) return null;
  try {
    const base = new URL(input.productBase);
    const destination = new URL(input.destination);
    if (!["http:", "https:"].includes(base.protocol) ||
        base.username || base.password || destination.username || destination.password ||
        !shouldUseSessionHandoff(destination.toString(), base.toString()) ||
        !/^\/super-admin(?:\/|$)/.test(destination.pathname)) return null;
    const handoff = new URL("/api/auth/handoff", base);
    handoff.searchParams.set("payload", createSessionHandoffPayload({
      accessToken: input.accessToken,
      refreshToken: input.refreshToken,
      destination: destination.toString(),
    }));
    return handoff.toString();
  } catch {
    return null;
  }
}
