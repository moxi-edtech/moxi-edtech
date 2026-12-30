import { createServerClient } from "@supabase/ssr";
import { createAuthRefreshFetch } from "./refresh-singleflight";
export { createAuthRefreshFetch } from "./refresh-singleflight";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../../types/supabase";

export type TenantType = "k12" | "formacao" | "solo_creator";
export type ProductContext = "k12" | "formacao";

type MiddlewareRequestLike = {
  cookies: {
    getAll: () => Array<{ name: string; value: string }>;
  };
  nextUrl: {
    clone: () => URL;
    protocol: string;
    hostname: string;
    pathname: string;
    search: string;
  };
};

type MiddlewareResponseLike = {
  cookies: {
    set: (name: string, value: string, options?: Record<string, unknown>) => void;
  };
};

type EscolaMembershipRow = Pick<
  Database["public"]["Tables"]["escola_users"]["Row"],
  "escola_id" | "papel" | "tenant_type" | "created_at"
> & {
  escola: Pick<Database["public"]["Tables"]["escolas"]["Row"], "tenant_type">[] | null;
};

export type DbAuthContext = {
  hasSession: boolean;
  userId: string | null;
  tenantId: string | null;
  role: string | null;
  tenantType: TenantType | null;
};

type AuthCookieLike = {
  name: string;
  value: string;
};

type SupabaseCookieSource = {
  source: string;
  refreshTokenHash: string | null;
};

function isIgnoredSupabaseDebugPath(pathname: string) {
  return (
    pathname === "/sw.js" ||
    pathname === "/manifest.json" ||
    pathname === "/favicon.ico" ||
    pathname === "/offline.html" ||
    pathname.startsWith("/icons/")
  );
}

export function shouldInstrumentSupabaseDebugPath(pathname: string | null | undefined) {
  if (!pathname) return false;
  if (isIgnoredSupabaseDebugPath(pathname)) return false;
  if (pathname === "/api/auth/handoff" || pathname === "/redirect") return true;
  return /^\/escola\/[^/]+\/aluno\/dashboard(?:\/|$)/.test(pathname);
}

async function sha256Short(value: string) {
  const data = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 12);
}

function safeJsonParse(value: string) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function tryDecodeBase64Url(value: string) {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
    const decoded = atob(`${normalized}${pad}`);
    return decoded;
  } catch {
    return null;
  }
}

function extractRefreshTokenCandidate(value: unknown): string | null {
  if (!value) return null;

  if (typeof value === "string") {
    const cleanStr = value.startsWith("base64-") ? value.slice(7) : value;
    const json = safeJsonParse(cleanStr);
    if (json) return extractRefreshTokenCandidate(json);

    const decoded = tryDecodeBase64Url(cleanStr);
    if (decoded) {
      const decodedJson = safeJsonParse(decoded);
      if (decodedJson) return extractRefreshTokenCandidate(decodedJson);
    }

    return null;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const candidate = extractRefreshTokenCandidate(item);
      if (candidate) return candidate;
    }
    return typeof value[1] === "string" ? value[1] : null;
  }

  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.refresh_token === "string") return record.refresh_token;
    if (record.currentSession) return extractRefreshTokenCandidate(record.currentSession);
    if (record.session) return extractRefreshTokenCandidate(record.session);
    if (record.value) return extractRefreshTokenCandidate(record.value);
  }

  return null;
}

function isSupabaseAuthCookieName(name: string) {
  return (
    name.startsWith("sb-") &&
    (name.includes("auth-token") || name.includes("access-token") || name.includes("refresh-token"))
  );
}

function splitSupabaseCookieName(name: string) {
  if (!isSupabaseAuthCookieName(name)) return null;

  const chunkMatch = name.match(/^(.*)\.(\d+)$/);
  if (!chunkMatch) {
    return { baseName: name, chunkIndex: null as number | null };
  }

  return {
    baseName: chunkMatch[1],
    chunkIndex: Number(chunkMatch[2]),
  };
}

export function getSupabaseAuthCookieConflicts(cookies: AuthCookieLike[]) {
  const grouped = new Map<string, { hasBase: boolean; chunkIndexes: number[] }>();

  for (const cookie of cookies) {
    const parts = splitSupabaseCookieName(cookie.name);
    if (!parts) continue;

    const current = grouped.get(parts.baseName) ?? { hasBase: false, chunkIndexes: [] };
    if (parts.chunkIndex === null) {
      current.hasBase = true;
    } else {
      current.chunkIndexes.push(parts.chunkIndex);
    }
    grouped.set(parts.baseName, current);
  }

  return Array.from(grouped.entries())
    .filter(([, value]) => value.hasBase && value.chunkIndexes.length > 0)
    .map(([baseName, value]) => ({
      baseName,
      chunkIndexes: value.chunkIndexes.sort((a, b) => a - b),
    }));
}

// Serialized placeholder values are not session objects. Do not give them to GoTrue,
 // which may try to attach a user to a primitive during session hydration.
function isInvalidSessionLiteral(value: string): boolean {
  const raw = value.trim();
  const decoded = raw.startsWith("base64-") ? tryDecodeBase64Url(raw.slice(7))?.trim() : raw;
  return decoded != null && /^(?:undefined|null|"undefined"|"null")$/i.test(decoded);
}

export function normalizeSupabaseAuthCookies<T extends AuthCookieLike>(cookies: T[]): T[] {
  const grouped = new Map<string, {
    baseCookies: T[];
    chunks: Array<{ index: number; cookie: T }>;
  }>();

  for (const cookie of cookies) {
    const parts = splitSupabaseCookieName(cookie.name);
    if (!parts) continue;

    const current = grouped.get(parts.baseName) ?? { baseCookies: [], chunks: [] };
    if (parts.chunkIndex === null) {
      current.baseCookies.push(cookie);
    } else {
      current.chunks.push({ index: parts.chunkIndex, cookie });
    }
    grouped.set(parts.baseName, current);
  }

  const normalized: T[] = [];
  
  for (const cookie of cookies) {
    if (!isSupabaseAuthCookieName(cookie.name)) {
      normalized.push(cookie);
    }
  }

  for (const [baseName, group] of grouped.entries()) {
    const baseCookies = group.baseCookies;
    const chunks = group.chunks;

    const validBaseCookies = baseCookies.filter(c => {
      const val = (c.value ?? "").trim();
      return val !== "" && val !== "base64-" && !isInvalidSessionLiteral(val);
    });

    const validChunks = chunks.filter(ch => {
      const val = (ch.cookie.value ?? "").trim();
      return val !== "" && val !== "base64-";
    });

    const hasBaseCookie = baseCookies.length > 0;
    const baseCookieSize = baseCookies.map(c => (c.value ?? "").length).join(",");
    const chunkIndexes = chunks.map(ch => ch.index).sort((a, b) => a - b);
    const chunkSizes = chunks.map(ch => (ch.cookie.value ?? "").length);
    
    let selectedSource: "base" | "chunks" | "invalid_chunks" | "none" = "none";
    let reconstructedValue = "";

    if (validChunks.length > 0 && validBaseCookies.length === 0) {
      validChunks.sort((a, b) => a.index - b.index);
      let isContiguous = true;
      for (let i = 0; i < validChunks.length; i++) {
        if (validChunks[i].index !== i) {
          isContiguous = false;
          break;
        }
      }

      if (isContiguous) {
        reconstructedValue = validChunks.map(ch => ch.cookie.value).join("");
        selectedSource = "chunks";
      } else {
        selectedSource = "invalid_chunks";
      }
    } else if (validBaseCookies.length > 0) {
      reconstructedValue = validBaseCookies[0].value;
      selectedSource = "base";
    }

    const tokenInfo = extractRefreshTokenCandidate(reconstructedValue);
    const refreshTokenPresent = Boolean(tokenInfo);

    if (process.env.SUPABASE_COOKIE_ADAPTER_INSTRUMENTATION === "1") {
      console.info(
        JSON.stringify({
          event: "supabase_cookie_adapter_instrumentation",
          storage_key: baseName,
          has_base_cookie: hasBaseCookie,
          base_cookie_size: baseCookieSize,
          chunk_indexes: chunkIndexes,
          selected_source: selectedSource,
          refresh_token_present: refreshTokenPresent,
          timestamp: new Date().toISOString(),
        })
      );
    }

    if (isInvalidSessionLiteral(reconstructedValue)) continue;

    if (selectedSource === "chunks") {
      normalized.push({
        name: baseName,
        value: reconstructedValue,
      } as T);
    } else if (selectedSource === "base") {
      normalized.push({
        name: baseName,
        value: reconstructedValue,
      } as T);
    } else {
      if (baseCookies.length > 0 && !isInvalidSessionLiteral(baseCookies[0].value)) {
        normalized.push(baseCookies[0]);
      }
    }
  }

  return normalized;
}

async function describeSupabaseCookieSources(cookies: AuthCookieLike[]): Promise<SupabaseCookieSource[]> {
  const grouped = new Map<string, { baseValue: string | null; chunks: Array<{ index: number; value: string }> }>();

  for (const cookie of cookies) {
    const parts = splitSupabaseCookieName(cookie.name);
    if (!parts) continue;

    const current = grouped.get(parts.baseName) ?? { baseValue: null, chunks: [] };
    if (parts.chunkIndex === null) {
      current.baseValue = cookie.value;
    } else {
      current.chunks.push({ index: parts.chunkIndex, value: cookie.value });
    }
    grouped.set(parts.baseName, current);
  }

  const sources: SupabaseCookieSource[] = [];
  for (const [baseName, value] of grouped.entries()) {
    if (value.baseValue) {
      const refreshToken = extractRefreshTokenCandidate(value.baseValue);
      sources.push({
        source: baseName,
        refreshTokenHash: refreshToken ? await sha256Short(refreshToken) : null,
      });
    }

    if (value.chunks.length > 0) {
      const chunkValue = value.chunks
        .sort((a, b) => a.index - b.index)
        .map((chunk) => chunk.value)
        .join("");
      const refreshToken = extractRefreshTokenCandidate(chunkValue);
      sources.push({
        source: `${baseName}.${value.chunks.map((chunk) => chunk.index).join(".")}`,
        refreshTokenHash: refreshToken ? await sha256Short(refreshToken) : null,
      });
    }
  }

  return sources;
}

export function logSupabaseCookieSnapshot(params: {
  label: string;
  requestPath?: string | null;
  cookies: AuthCookieLike[];
}) {
  if (!shouldInstrumentSupabaseDebugPath(params.requestPath)) return;

  void (async () => {
    const conflicts = getSupabaseAuthCookieConflicts(params.cookies);
    const sources = await describeSupabaseCookieSources(params.cookies);
    console.info(
      JSON.stringify({
        event: "supabase_cookie_snapshot",
        label: params.label,
        request_path: params.requestPath ?? null,
        timestamp: new Date().toISOString(),
        cookies: params.cookies.map((cookie) => ({
          name: cookie.name,
          size: String(cookie.value ?? "").length,
          domain: null,
          path: null,
        })),
        conflicts: conflicts.map((conflict) => ({
          base_name: conflict.baseName,
          chunk_indexes: conflict.chunkIndexes,
        })),
        sources,
      })
    );
  })();
}

async function readRequestBody(input: RequestInfo | URL, init?: RequestInit) {
  if (init?.body && typeof init.body === "string") return init.body;
  if (init?.body instanceof URLSearchParams) return init.body.toString();
  if (typeof Request !== "undefined" && input instanceof Request) {
    try {
      return await input.clone().text();
    } catch {
      return "";
    }
  }
  return "";
}

function extractRefreshTokenFromBody(body: string) {
  if (!body) return { grantType: null as string | null, refreshToken: null as string | null };
  try {
    const params = new URLSearchParams(body);
    return {
      grantType: params.get("grant_type"),
      refreshToken: params.get("refresh_token"),
    };
  } catch {
    return { grantType: null, refreshToken: null };
  }
}

export function createSupabaseDebugFetch(params: {
  label: string;
  requestPath?: string | null;
  cookies: AuthCookieLike[];
}) {
  const baseFetch = globalThis.fetch.bind(globalThis);

  return async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!shouldInstrumentSupabaseDebugPath(params.requestPath)) {
      return baseFetch(input, init);
    }

    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET");
    if (url.includes("/auth/v1/token") || url.includes("/auth/v1/user")) {
      const body = await readRequestBody(input, init);
      const tokenInfo = extractRefreshTokenFromBody(body);
      console.info(
        JSON.stringify({
          event: "supabase_auth_request",
          label: params.label,
          request_path: params.requestPath ?? null,
          timestamp: new Date().toISOString(),
          method,
          url_path: new URL(url).pathname,
          grant_type: tokenInfo.grantType,
          refresh_token_hash: tokenInfo.refreshToken ? await sha256Short(tokenInfo.refreshToken) : null,
        })
      );
    }

    return baseFetch(input, init);
  };
}

export function resolveSharedCookieOptions(params: {
  nodeEnv: string | undefined;
  domainEnv?: string | null;
  sameSiteEnv?: string | null;
  browserHostname?: string | null;
  isHttps?: boolean;
}) {
  const nodeEnv = String(params.nodeEnv ?? "").trim().toLowerCase();
  const isProduction = nodeEnv === "production";
  const browserHost = String(params.browserHostname ?? "").trim().toLowerCase();
  const isIpAddressHost =
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(browserHost) ||
    /^\[[0-9a-f:]+\]$/i.test(browserHost);
  const isPlainLocalhost = browserHost === "localhost" || browserHost === "127.0.0.1";
  
  // Se estivermos em qualquer subdomínio do klasse.ao, forçamos o uso do domínio wildcard
  const isBrowserHostKlasse = browserHost.endsWith(".klasse.ao") || browserHost === "klasse.ao";

  // Em desenvolvimento, suportamos wildcard para lvh.me e localhost se o host os contiver
  const isLocalWildcard = browserHost.endsWith(".lvh.me") || browserHost.endsWith(".localhost");

  const configuredDomain = isIpAddressHost || isPlainLocalhost ? "" : String(params.domainEnv ?? "").trim();
  let domain = configuredDomain;
  
  if (!domain) {
    if (isBrowserHostKlasse || isProduction) {
      domain = ".klasse.ao";
    } else if (isLocalWildcard) {
      domain = browserHost.endsWith(".lvh.me") ? ".lvh.me" : ".localhost";
    }
  }

  const sameSiteRaw = String(params.sameSiteEnv ?? "lax")
    .trim()
    .toLowerCase();
  const sameSite: "lax" | "strict" | "none" =
    sameSiteRaw === "strict" || sameSiteRaw === "none" ? sameSiteRaw : "lax";

  // Se estivermos no klasse.ao, forçamos secure true pois usamos HTTPS sempre lá
  const secure = params.isHttps || isProduction || isBrowserHostKlasse;

  return {
    ...(domain ? { domain } : {}),
    path: "/",
    sameSite,
    secure,
    httpOnly: false,
  };
}

// Reuse a client only for the same request and response; never cache authorization across requests.
const middlewareClients = new WeakMap<MiddlewareRequestLike, { response: MiddlewareResponseLike; client: SupabaseClient<Database>; url: string; key: string }>();

export function createMiddlewareSupabaseClient(params: {
  request: MiddlewareRequestLike;
  response: MiddlewareResponseLike;
  supabaseUrl?: string | null;
  supabaseAnonKey?: string | null;
  cookieDomain?: string | null;
  cookieSameSite?: string | null;
  nodeEnv?: string;
  signal?: AbortSignal;
  observeFetch?: (base: typeof fetch) => typeof fetch;
}): SupabaseClient<Database> | null {
  const url = String(params.supabaseUrl ?? "").trim();
  const key = String(params.supabaseAnonKey ?? "").trim();
  if (!url || !key) return null;
  const existing = middlewareClients.get(params.request);
  if (existing && existing.response === params.response && existing.url === url && existing.key === key) return existing.client;

  const cookieOptions = resolveSharedCookieOptions({
    nodeEnv: params.nodeEnv,
    domainEnv: params.cookieDomain,
    sameSiteEnv: params.cookieSameSite,
    browserHostname: params.request.nextUrl.hostname,
    isHttps: params.request.nextUrl.protocol === "https:",
  });
  const requestCookies = params.request.cookies.getAll();
  logSupabaseCookieSnapshot({
    label: "middleware_supabase_client",
    requestPath: params.request.nextUrl.pathname,
    cookies: requestCookies,
  });

  const authFetch = createAuthRefreshFetch(url, createSupabaseDebugFetch({
    label: "middleware_supabase_client",
    requestPath: params.request.nextUrl.pathname,
    cookies: requestCookies,
  }), params.signal);
  const client = createServerClient<Database>(url, key, {
    cookieOptions,
    global: { fetch: params.observeFetch?.(authFetch) ?? authFetch },
    cookies: {
      getAll() {
        return normalizeSupabaseAuthCookies(params.request.cookies.getAll());
      },
      setAll(cookiesToSet) {
        if (params.signal?.aborted) return;
        cookiesToSet.forEach(({ name, value, options }) => {
          params.response.cookies.set(name, value, options);
        });
      },
    },
  });
  middlewareClients.set(params.request, { response: params.response, client, url, key });
  return client;
}

function normalizeTenantType(value: unknown): TenantType | null {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase();
  if (normalized === "k12" || normalized === "formacao" || normalized === "solo_creator") return normalized;
  return null;
}

function resolveMembershipTenantType(row: EscolaMembershipRow | null): TenantType | null {
  if (!row) return null;
  const escolaTenant = Array.isArray(row.escola) ? row.escola[0]?.tenant_type : null;
  return normalizeTenantType(row.tenant_type ?? escolaTenant ?? null);
}

function readUnverifiedSessionSubject(session: unknown): string | null {
  // Speculation hint only: the subject is never trusted. Rows read with it are
  // used solely when auth.getUser() confirms the exact same user id, and the
  // queries themselves stay RLS-bound to the presented JWT.
  const token = (session as { access_token?: unknown } | null)?.access_token;
  if (typeof token !== "string") return null;
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const claims = JSON.parse(atob(padded)) as { sub?: unknown };
    return typeof claims.sub === "string" && claims.sub ? claims.sub : null;
  } catch {
    return null;
  }
}

export async function resolveDbAuthContext(params: {
  supabase: SupabaseClient<Database>;
  preferredTenantType?: TenantType | null;
}): Promise<DbAuthContext> {
  const readRows = (userId: string) => Promise.all([
    params.supabase.from("profiles")
      .select("current_escola_id,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1),
    params.supabase.from("escola_users")
      .select("escola_id,papel,tenant_type,created_at,escola:escolas(tenant_type)")
      .eq("user_id", userId)
      .order("created_at", { ascending: false }),
  ]);

  // getSession() is local (cookie read; refresh only when expired). When it
  // yields a subject, profile/membership reads run in parallel with the
  // authoritative getUser() instead of after it: same fetches, one less
  // sequential stage. Speculative rows are discarded unless getUser()
  // confirms the identical user; on mismatch the reads repeat for the
  // verified id, preserving the previous semantics exactly.
  const { data: sessionRes } = await params.supabase.auth.getSession().catch(() => ({ data: null }));
  const speculativeSubject = readUnverifiedSessionSubject(sessionRes?.session);

  const [authRes, speculativeRows] = await Promise.all([
    params.supabase.auth.getUser(),
    speculativeSubject ? readRows(speculativeSubject) : Promise.resolve(null),
  ]);
  const user = authRes?.data?.user;
  if (!user) {
    return {
      hasSession: false,
      userId: null,
      tenantId: null,
      role: null,
      tenantType: null,
    };
  }

  const [profile, membership] =
    speculativeRows && speculativeSubject === user.id
      ? speculativeRows
      : await readRows(user.id);
  const profileRows = profile.data;
  const membershipRows = membership.data;
  const currentEscolaId = profileRows?.[0]?.current_escola_id ?? null;
  const memberships = (membershipRows ?? []) as unknown as EscolaMembershipRow[];

  const selectedMembership =
    memberships.find((row) => row.escola_id === currentEscolaId) ??
    (params.preferredTenantType
      ? memberships.find((row) => resolveMembershipTenantType(row) === params.preferredTenantType)
      : null) ??
    memberships[0] ??
    null;

  return {
    hasSession: true,
    userId: user.id,
    tenantId: selectedMembership?.escola_id ?? null,
    role: selectedMembership?.papel?.trim().toLowerCase() ?? null,
    tenantType: resolveMembershipTenantType(selectedMembership),
  };
}

export function buildProductRedirectUrl(params: {
  requestUrl: URL;
  targetProduct: ProductContext;
  pathname: string;
  localK12Origin?: string;
  localFormacaoOrigin?: string;
}) {
  const redirectUrl = new URL(params.requestUrl.toString());
  const isLocalRequestHost =
    redirectUrl.hostname === "localhost" ||
    redirectUrl.hostname === "127.0.0.1" ||
    redirectUrl.hostname.endsWith(".localhost");

  if (isLocalRequestHost) {
    const originRaw =
      params.targetProduct === "formacao"
        ? params.localFormacaoOrigin ?? "http://localhost:3001"
        : params.localK12Origin ?? "http://localhost:3000";

    try {
      const origin = new URL(originRaw);
      redirectUrl.protocol = origin.protocol;
      redirectUrl.hostname = origin.hostname;
      redirectUrl.port = origin.port;
    } catch {
      redirectUrl.hostname = params.targetProduct === "formacao" ? "formacao.klasse.ao" : "app.klasse.ao";
    }
  } else {
    redirectUrl.hostname = params.targetProduct === "formacao" ? "formacao.klasse.ao" : "app.klasse.ao";
  }

  redirectUrl.pathname = params.pathname;
  if (redirectUrl.protocol === "http:" && redirectUrl.hostname.endsWith("klasse.ao")) {
    redirectUrl.protocol = "https:";
    redirectUrl.port = "";
  }

  return redirectUrl;
}

export function serializeCookieHeader(
  name: string,
  value: string,
  options: {
    path?: string;
    domain?: string;
    maxAge?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: "lax" | "strict" | "none";
  }
) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (options.path) parts.push(`Path=${options.path}`);
  if (options.domain) parts.push(`Domain=${options.domain}`);
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
  if (options.httpOnly) parts.push("HttpOnly");
  if (options.secure) parts.push("Secure");
  if (options.sameSite) {
    const ss = options.sameSite.charAt(0).toUpperCase() + options.sameSite.slice(1);
    parts.push(`SameSite=${ss}`);
  }
  return parts.join("; ");
}

export function appendResponseCookie(
  response: { headers: { append: (name: string, value: string) => void } },
  name: string,
  value: string,
  options: {
    path?: string;
    domain?: string;
    maxAge?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: "lax" | "strict" | "none";
  }
) {
  response.headers.append("Set-Cookie", serializeCookieHeader(name, value, options));
}

export function appendExpireResponseCookie(
  response: { headers: { append: (name: string, value: string) => void } },
  name: string,
  domain?: string
) {
  appendResponseCookie(response, name, "", {
    path: "/",
    maxAge: 0,
    httpOnly: false,
    secure: true,
    sameSite: "lax",
    ...(domain ? { domain } : {}),
  });
}

export type PasswordRotationStatus = {
  required: boolean;
  generation: string | null;
  session_stale: boolean;
  can_recover: boolean;
  aal2: boolean;
  /**
   * Identity of the exact JWT PostgREST just validated in the rotation
   * RPC. Null when cookie and bearer are different identities (ambiguous
   * for the handler) or no identity was checked.
   */
  verifiedIdentity?: {
    userId: string;
    email: string | null;
    tokenFingerprint: string;
  } | null;
};

function readJwtIdentityClaims(token: string): { userId: string; email: string | null } | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const claims = JSON.parse(atob(padded)) as { sub?: unknown; email?: unknown };
    if (typeof claims.sub !== "string" || !claims.sub) return null;
    return { userId: claims.sub, email: typeof claims.email === "string" ? claims.email : null };
  } catch {
    return null;
  }
}

export async function readPasswordRotationStatus(supabase: SupabaseClient<any>): Promise<PasswordRotationStatus> {
  const { data, error } = await supabase.rpc("klasse_password_rotation_status");
  if (error || !data || typeof data.required !== "boolean" ||
      typeof data.session_stale !== "boolean" || typeof data.can_recover !== "boolean" || typeof data.aal2 !== "boolean" ||
      (data.required && typeof data.generation !== "string")) {
    throw new Error("PASSWORD_ROTATION_STATUS_UNAVAILABLE");
  }
  return data as PasswordRotationStatus;
}

/** A PostgREST RPC validates the supplied JWT; no client claim is authoritative. */
export async function readBearerPasswordRotationStatus(url: string, key: string, token: string, requestFetch?: typeof fetch) {
  const { createClient } = await import("@supabase/supabase-js");
  return readPasswordRotationStatus(createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` }, ...(requestFetch ? { fetch: requestFetch } : {}) },
  }));
}

export function isTransientAuthError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { status?: number; name?: string; code?: string };
  return e.name === "AuthRetryableFetchError" || e.code === "conflict" || e.status === 409 || e.status === 429 || (typeof e.status === "number" && e.status >= 500);
}

export function passwordRotationBlocked(status: PasswordRotationStatus) {
  return status.required || status.session_stale;
}

/** Check each supplied identity: a clean cookie must not mask a blocked bearer. */
export async function checkPasswordRotationRequest(params: {
  cookieClient: SupabaseClient<any> | null;
  hasAuthCookie: boolean;
  authorization: string | null;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  requestFetch?: typeof fetch;
}): Promise<PasswordRotationStatus | null> {
  let result: PasswordRotationStatus | null = null;
  let cookieToken: string | null = null;
  // Only an explicitly checked JWT may satisfy both identities.
  const token = /^Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(params.authorization ?? "")?.[1];
  if (params.hasAuthCookie) {
    if (!params.cookieClient) throw new Error("PASSWORD_ROTATION_STATUS_UNAVAILABLE");
    const { data, error } = await params.cookieClient.auth.getSession();
    if (error && isTransientAuthError(error)) throw new Error("PASSWORD_ROTATION_STATUS_UNAVAILABLE");
    if (error || !data?.session || typeof data.session !== "object" || typeof data.session.access_token !== "string" || !data.session.access_token) throw new Error("PASSWORD_ROTATION_SESSION_UNAVAILABLE");
    // getSession supplies a token only. PostgREST validates the exact JWT.
    cookieToken = data.session.access_token;
    if (token && token === data.session.access_token) {
      if (!params.supabaseUrl || !params.supabaseAnonKey) throw new Error("PASSWORD_ROTATION_STATUS_UNAVAILABLE");
      result = await readBearerPasswordRotationStatus(params.supabaseUrl, params.supabaseAnonKey, token, params.requestFetch);
      const claims = readJwtIdentityClaims(token);
      result.verifiedIdentity = claims
        ? { ...claims, tokenFingerprint: await tokenFingerprint(token) }
        : null;
      return result;
    }
    if (!params.supabaseUrl || !params.supabaseAnonKey) throw new Error("PASSWORD_ROTATION_STATUS_UNAVAILABLE");
    result = await readBearerPasswordRotationStatus(params.supabaseUrl, params.supabaseAnonKey, data.session.access_token, params.requestFetch);
  }
  // A different bearer must be checked independently of the cookie.
  if (token) {
    if (!params.supabaseUrl || !params.supabaseAnonKey) throw new Error("PASSWORD_ROTATION_STATUS_UNAVAILABLE");
    const bearer = await readBearerPasswordRotationStatus(params.supabaseUrl, params.supabaseAnonKey, token, params.requestFetch);
    if (!result || passwordRotationBlocked(bearer)) result = bearer;
  }
  if (result) {
    // Both identities were validated above; only a single unambiguous one
    // may be handed to the handler. Cookie+bearer differing means the
    // handler must resolve identity itself (getUser fallback).
    const singleToken = cookieToken && token && cookieToken !== token ? null : (cookieToken ?? token ?? null);
    const claims = singleToken ? readJwtIdentityClaims(singleToken) : null;
    result.verifiedIdentity = claims && singleToken
      ? { ...claims, tokenFingerprint: await tokenFingerprint(singleToken) }
      : null;
  }
  return result;
}

export function passwordRotationRecoveryPath(_state: PasswordRotationStatus) {
  return "/reset-password";
}

export function isPasswordRotationExemptPath(pathname: string) {
  return [
    "/reset-password", "/forgot-password", "/auth-recover",
    "/api/auth/password-rotation", "/api/auth/logout", "/api/auth/handoff",
    "/logout",
  ].includes(pathname);
}

// ---------------------------------------------------------------------------
// Verified identity header (middleware -> handler), option D.
//
// The middleware already pays the password-rotation RPC on every
// authenticated request; PostgREST validates the exact JWT presented there,
// so the sub/email claims of that same token are verified identity, not
// client claims. The middleware re-issues that identity as a short-lived
// HMAC-signed internal header (always overwriting any inbound value) and
// the canonical handler helper trusts it only after signature, expiry and
// token-fingerprint checks. Anything absent/invalid/expired falls back to
// auth.getUser(), so the revocation window is exactly the one the
// middleware already had: rotation/session-liveness still runs per request.
// ---------------------------------------------------------------------------

export const VERIFIED_IDENTITY_HEADER = "x-klasse-verified-identity";
export const VERIFIED_IDENTITY_TTL_SECONDS = 60;

export type VerifiedIdentity = {
  userId: string;
  email: string | null;
  tenantId: string | null;
  role: string | null;
  tokenFingerprint: string;
  expiresAt: number;
};

type VerifiedIdentityPayload = {
  v: 1;
  uid: string;
  email: string | null;
  tenant_id: string | null;
  role: string | null;
  tfp: string;
  iat: number;
  exp: number;
};

/**
 * Same secret chain as the klasse_ctx cookie, but fail-closed in
 * production: without a configured secret the header is neither issued nor
 * accepted (handlers fall back to getUser). A known dev fallback must
 * never sign production identity.
 */
export function resolveVerifiedIdentitySecret(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const configured =
    env.KLASSE_CONTEXT_COOKIE_SECRET?.trim() ||
    env.AUTH_CONTEXT_COOKIE_SECRET?.trim() ||
    env.CRON_SECRET?.trim() ||
    env.AUTH_ADMIN_JOB_TOKEN?.trim() ||
    "";
  if (configured) return configured;
  return env.NODE_ENV === "production" ? null : "dev-only-klasse-context-secret";
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecodeText(value: string): string | null {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

async function hmacSha256Base64Url(secret: string, payload: string): Promise<string | null> {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.subtle) return null;
  const key = await cryptoApi.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await cryptoApi.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return base64UrlEncodeBytes(new Uint8Array(signature));
}

function timingSafeEqualText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function tokenFingerprint(token: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

export async function encodeVerifiedIdentityHeader(
  identity: Omit<VerifiedIdentity, "expiresAt">,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<string | null> {
  const payload: VerifiedIdentityPayload = {
    v: 1,
    uid: identity.userId,
    email: identity.email,
    tenant_id: identity.tenantId,
    role: identity.role,
    tfp: identity.tokenFingerprint,
    iat: nowSeconds,
    exp: nowSeconds + VERIFIED_IDENTITY_TTL_SECONDS,
  };
  const encoded = base64UrlEncodeBytes(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await hmacSha256Base64Url(secret, encoded);
  return signature ? `${encoded}.${signature}` : null;
}

export async function decodeVerifiedIdentityHeader(
  raw: string | null | undefined,
  secret: string | null,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<VerifiedIdentity | null> {
  if (!raw || !secret) return null;
  const [encoded, signature, extra] = raw.split(".");
  if (!encoded || !signature || extra !== undefined) return null;
  const expected = await hmacSha256Base64Url(secret, encoded);
  if (!expected || !timingSafeEqualText(expected, signature)) return null;
  const json = base64UrlDecodeText(encoded);
  if (!json) return null;
  try {
    const payload = JSON.parse(json) as VerifiedIdentityPayload;
    if (payload.v !== 1 || !payload.uid || !payload.tfp || !payload.exp) return null;
    if (payload.exp <= nowSeconds || payload.iat > nowSeconds + 5) return null;
    return {
      userId: payload.uid,
      email: payload.email ?? null,
      tenantId: payload.tenant_id ?? null,
      role: payload.role ?? null,
      tokenFingerprint: payload.tfp,
      expiresAt: payload.exp,
    };
  } catch {
    return null;
  }
}

type VerifiedUserClient = {
  auth: {
    getUser: () => Promise<{ data: { user: any }; error: any }>;
    getSession?: () => Promise<{ data: { session: { access_token?: string } | null }; error: any }>;
  };
};

/**
 * Canonical handler identity: signed middleware header when it verifies
 * AND is bound to the token this request actually presented (bearer or
 * session cookie), otherwise the previous auth.getUser() path unchanged.
 * Tenant/role in the payload are routing context only; authorization in
 * the handler (membership/RPC/RLS) stays fresh and mandatory.
 */
export async function resolveVerifiedUser(
  supabase: VerifiedUserClient,
  params: {
    headerValue: string | null | undefined;
    secret: string | null;
    authorization?: string | null;
    nowSeconds?: number;
  },
): Promise<{ user: any; error: any; source: "middleware" | "getUser"; identity: VerifiedIdentity | null }> {
  const identity = await decodeVerifiedIdentityHeader(params.headerValue, params.secret, params.nowSeconds);
  if (identity) {
    const bearer = /^Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(params.authorization ?? "")?.[1];
    let bound = bearer ? timingSafeEqualText(await tokenFingerprint(bearer), identity.tokenFingerprint) : false;
    if (!bound && supabase.auth.getSession) {
      const { data } = await supabase.auth.getSession().catch(() => ({ data: null }));
      const sessionToken = data?.session?.access_token;
      if (typeof sessionToken === "string" && sessionToken) {
        bound = timingSafeEqualText(await tokenFingerprint(sessionToken), identity.tokenFingerprint);
      }
    }
    if (bound) {
      return {
        user: {
          id: identity.userId,
          email: identity.email ?? "",
          aud: "authenticated",
          role: "authenticated",
          app_metadata: identity.tenantId ? { escola_id: identity.tenantId } : {},
          user_metadata: {},
          created_at: "",
        },
        error: null,
        source: "middleware",
        identity,
      };
    }
  }
  const { data, error } = await supabase.auth.getUser();
  return { user: error ? null : data?.user ?? null, error: error ?? null, source: "getUser", identity: null };
}
