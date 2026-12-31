/**
 * Homologation only. A Service binding selects the already-existing QA App
 * Worker; never send a QA credential in a global fetch or in an Access header.
 */
export const QA_AUTH_ORIGIN = "https://klasse-auth-homologacao.fornet069.workers.dev";
export const QA_APP_ORIGIN = "https://klasse-app-homologacao.fornet069.workers.dev";
export const QA_SUPABASE_URL = "https://hjmcxqchhqrjxdwrootk.supabase.co";
export const QA_IDENTIFIER_BINDING = "KLASSE_QA_AUTH_RESOLVER";
const QA_TOKEN = /^[0-9a-f]{64}$/;
const PROCESS_NUMBER = /^(?:[A-Z][A-Z0-9]{2,7}\d{5}|[A-Z]{2,8}-\d{3,}|[A-Z]{2,8}-\d{4}-\d{6}|\d{5,})$/i;

export type QaResolverEnvironment = {
  authOrigin?: string;
  appOrigin?: string;
  publicSupabaseUrl?: string;
  serverSupabaseUrl?: string;
  authAdminOrigin?: string;
  token?: string;
};
export type QaAppWorker = { fetch(request: Request): Promise<Response> };

/** Any QA indicator forces the QA-only path, even if it is incomplete. */
export function hasQaResolverContext(env: QaResolverEnvironment): boolean {
  return Boolean(env.token) || env.authOrigin === QA_AUTH_ORIGIN ||
    env.appOrigin === QA_APP_ORIGIN || env.authAdminOrigin === QA_APP_ORIGIN ||
    env.publicSupabaseUrl === QA_SUPABASE_URL || env.serverSupabaseUrl === QA_SUPABASE_URL;
}

export function canUseQaResolver(env: QaResolverEnvironment): boolean {
  return env.authOrigin === QA_AUTH_ORIGIN && env.appOrigin === QA_APP_ORIGIN &&
    (!env.authAdminOrigin || env.authAdminOrigin === QA_APP_ORIGIN) &&
    env.publicSupabaseUrl === QA_SUPABASE_URL && env.serverSupabaseUrl === QA_SUPABASE_URL &&
    QA_TOKEN.test(env.token ?? "");
}

export function isQaProcessNumber(identifier: string): boolean {
  return identifier.length <= 64 && PROCESS_NUMBER.test(identifier);
}

export async function resolveQaIdentifier(
  identifier: string,
  env: QaResolverEnvironment,
  app: QaAppWorker | undefined,
): Promise<string | null> {
  if (!canUseQaResolver(env) || !app || !isQaProcessNumber(identifier)) return null;
  // Do not forward caller headers, cookies, passwords, Access tokens or an
  // arbitrary URL. A redirect may not carry the private credential onward.
  try {
    const response = await app.fetch(new Request(QA_APP_ORIGIN + "/api/jobs/auth-admin", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-klasse-qa-resolver-token": env.token!,
      },
      body: JSON.stringify({ action: "resolveIdentifierToEmail", payload: { identifier } }),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
    }));
    if (!response.ok) return null;
    const value = await response.json() as { ok?: boolean; data?: {email?: unknown} };
    const email = value.ok === true && typeof value.data?.email === "string" ? value.data.email.trim().toLowerCase() : "";
    return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
  } catch {
    return null;
  }
}
