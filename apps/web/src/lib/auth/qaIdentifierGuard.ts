import { timingSafeEqual } from "node:crypto";

/**
 * A QA-specific credential authorizes one read-only login lookup. It is NOT
 * AUTH_ADMIN_JOB_TOKEN or CRON_SECRET and can never authorize another action.
 */
const QA_ORIGIN = "https://klasse-app-homologacao.fornet069.workers.dev";
const QA_PROJECT = "hjmcxqchhqrjxdwrootk";
const QA_SUPABASE = "https://" + QA_PROJECT + ".supabase.co";
export const QA_RESOLVER_HEADER = "x-klasse-qa-resolver-token";
const TOKEN = /^[0-9a-f]{64}$/;
const PROCESS_NUMBER = /^(?:[A-Z][A-Z0-9]{2,7}\d{5}|[A-Z]{2,8}-\d{3,}|[A-Z]{2,8}-\d{4}-\d{6}|\d{5,})$/i;

type QaConfig = {
  appOrigin?: string;
  publicSupabaseUrl?: string;
  serverSupabaseUrl?: string;
  serviceRoleKey?: string;
  token?: string;
};

// Prevent a misplaced production key from ever being sent to a QA Supabase
// endpoint. Auth/REST still verifies the real JWT signature.
function isQaServiceRole(key: string | undefined): boolean {
  try {
    const pieces = key?.split(".") ?? [];
    if (pieces.length !== 3 || pieces.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) return false;
    const payload: unknown = JSON.parse(Buffer.from(pieces[1], "base64url").toString("utf8"));
    if (!payload || typeof payload !== "object") return false;
    const { ref, role, exp } = payload as Record<string, unknown>;
    return ref === QA_PROJECT && role === "service_role" && typeof exp === "number" && exp > Date.now()/1000;
  } catch {
    return false;
  }
}

export function isAuthorizedQaIdentifierRequest(req: Request, config: QaConfig): boolean {
  const sent = req.headers.get(QA_RESOLVER_HEADER) ?? "";
  const expected = config.token ?? "";
  const url = new URL(req.url);
  return req.method === "POST" && url.origin === QA_ORIGIN &&
    url.pathname === "/api/jobs/auth-admin" && url.search === "" &&
    config.appOrigin === QA_ORIGIN &&
    config.publicSupabaseUrl === QA_SUPABASE && config.serverSupabaseUrl === QA_SUPABASE &&
    isQaServiceRole(config.serviceRoleKey) &&
    TOKEN.test(sent) && TOKEN.test(expected) &&
    timingSafeEqual(Buffer.from(sent), Buffer.from(expected));
}

/** The restricted key does not authorize even other reads or audit writes. */
export function qaProcessIdentifier(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const request = body as Record<string, unknown>;
  if (Object.keys(request).sort().join(",") !== "action,payload" ||
      request.action !== "resolveIdentifierToEmail" ||
      !request.payload || typeof request.payload !== "object") return null;
  const payload = request.payload as Record<string, unknown>;
  return Object.keys(payload).join(",") === "identifier" && typeof payload.identifier === "string" &&
    payload.identifier.length <= 64 && PROCESS_NUMBER.test(payload.identifier) ? payload.identifier : null;
}

export type QaIdentifierReader = {
  profilesByProcess(numbers: string[]): Promise<Array<{ user_id?: string | null }> | null>;
  authEmailByUserId(userId: string): Promise<string | null>;
};

/** Only canonical process numbers and verified GoTrue emails, no phone/BI,
 * profile-email fallback, audit writes, or arbitrary auth-admin actions. */
export async function resolveQaProcessEmail(identifier: string, reader: QaIdentifierReader): Promise<string | null> {
  if (identifier.length > 64 || !PROCESS_NUMBER.test(identifier)) return null;
  const upper = identifier.toUpperCase();
  const compact = upper.replace(/[^A-Z0-9]/g, "");
  const parts = compact.match(/^([A-Z]+)(\d+)$/);
  const candidates = Array.from(new Set([upper, compact, ...(parts ? [parts[1] + "-" + parts[2]] : [])]));
  try {
    const profiles = await reader.profilesByProcess(candidates);
    // A collision is not a licence to choose the first user's email.
    const userId = profiles?.length === 1 ? profiles[0].user_id : null;
    if (!userId) return null;
    const email = (await reader.authEmailByUserId(userId))?.trim().toLowerCase() ?? "";
    return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
  } catch {
    return null;
  }
}
