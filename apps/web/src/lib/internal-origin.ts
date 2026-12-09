/**
 * Internal job calls carry a shared credential. Never derive their destination
 * from an unvalidated Host header: a forged Host would receive the job token
 * and the payload. Prefer an explicitly configured origin; otherwise accept
 * only loopback, the current Vercel deployment, or an explicit allowlist.
 */
const LOOPBACK_HOST = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/i;

export type InternalOriginEnv = Record<string, string | undefined>;

function parseOrigin(value: string | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    // Plain HTTP is acceptable only for local development.
    if (url.protocol === "http:" && !LOOPBACK_HOST.test(url.host)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function resolveInternalOrigin(
  requestUrl: string,
  env: InternalOriginEnv = process.env,
): string {
  const configured = parseOrigin(env.INTERNAL_APP_ORIGIN ?? env.NEXT_PUBLIC_APP_URL);
  const fallbackConfigured = (env.INTERNAL_APP_ORIGIN ?? env.NEXT_PUBLIC_APP_URL ?? "").trim();
  if (fallbackConfigured && !configured) throw new Error("INTERNAL_ORIGIN_INVALID");
  if (configured) return configured;

  const requestOrigin = parseOrigin(requestUrl);
  if (!requestOrigin) throw new Error("INTERNAL_ORIGIN_INVALID");
  const host = new URL(requestOrigin).host;
  if (LOOPBACK_HOST.test(host)) return requestOrigin;

  const vercelHost = (env.VERCEL_URL ?? "").trim().toLowerCase();
  if (vercelHost && host.toLowerCase() === vercelHost) return requestOrigin;

  const allowlist = (env.KLASSE_INTERNAL_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (allowlist.includes(requestOrigin)) return requestOrigin;

  throw new Error("INTERNAL_ORIGIN_UNTRUSTED");
}
