// apps/web/src/middleware.ts
import { NextResponse } from 'next/server';
import { isRecoveryResponsePath, isPublicRecoveryResource, isSupabaseSessionCookieName } from '@/lib/auth/recovery-fragment';
import { isPublicSchoolPageRequest, isPublicAdmissionApiRequest } from '@/lib/auth/public-school-routes';
import { isPublicPautaVerificationRequest } from '@/lib/pedagogico/pauta-verification-path';
import { isFinanceiroReceiptPrintRequest } from '@/lib/auth/receipt-print-route';
import type { NextRequest } from 'next/server';
import { isEscolaUuid } from '@/lib/tenant/escolaSlug';
import { resolveEscolaParam } from '@/lib/tenant/resolveEscolaParam';
import { logAuthEvent } from '@/lib/auth/logAuthEvent';
import { isProfessorPagePath, resolveLegacyProfessorPath } from '@/lib/professor/route-contract';
import {
  checkPasswordRotationRequest, passwordRotationBlocked, passwordRotationRecoveryPath, isPasswordRotationExemptPath,
  buildProductRedirectUrl,
  createMiddlewareSupabaseClient,
  getSupabaseAuthCookieConflicts,
  resolveDbAuthContext,
  encodeVerifiedIdentityHeader,
  resolveVerifiedIdentitySecret,
  VERIFIED_IDENTITY_HEADER,
  type DbAuthContext,
  type PasswordRotationStatus,
} from '@moxi/auth-middleware';
import {
  detectProductContextFromHostname,
  normalizeTenantType,
  type ProductContext,
  type TenantType,
} from '@moxi/tenant-sdk';
import { getDefaultK12PortalPathForRole, isRoleAllowedForProduct } from '@/lib/permissions';
import { isDirectorRole, isDirectorSchoolPath, directorRouteAlias, rewriteDirectorQuery } from '@/lib/institutional-access/director-routes';

type AuthContext = Pick<DbAuthContext, 'userId' | 'role' | 'tenantId' | 'tenantType'> & {
  escolaId: string | null;
  tenantSlug: string | null;
};

type TenantContextCookiePayload = {
  uid: string;
  tenant_id: string;
  tenant_slug?: string | null;
  tenant_type: TenantType;
  role: string;
  iat?: number;
  exp: number;
};

type TenantContextCookieCandidate = AuthContext & {
  issuedAt: number;
  expiresAt: number;
};

// Simulação de Rate Limiting simples em memória (Edge Runtime)
// Nota: Em produção real, o Edge Runtime pode resetar a memória entre instâncias.
// Para 100 escolas, o ideal é usar Upstash Redis ou similar.
const rateLimitMap = new Map<string, { count: number, lastReset: number }>();
const escolaSlugCache = new Map<string, { id: string; slug: string; expiresAt: number }>();

const LIMITS = {
  STRICT: { count: 5, windowMs: 60 * 1000 }, // 5 reqs por minuto
  PUBLIC: { count: 30, windowMs: 60 * 1000 }, // 30 reqs por minuto
  OPERATIONAL: { count: 120, windowMs: 60 * 1000 }, // 120 reqs por minuto para APIs operacionais autenticadas
};

const ESCOLA_SLUG_TTL_MS = 5 * 60 * 1000;
const TENANT_CONTEXT_COOKIE = 'klasse_ctx';
const UPSTASH_REDIS_REST_URL = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_REDIS_REST_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const CORS_ALLOWED_ORIGINS = (process.env.CORS_ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const LOCAL_ALLOWED_ORIGINS =
  process.env.NODE_ENV === 'production'
    ? []
	    : [
	        process.env.KLASSE_K12_LOCAL_ORIGIN ?? 'http://app.lvh.me:3001',
	        process.env.KLASSE_FORMACAO_LOCAL_ORIGIN ?? 'http://formacao.lvh.me:3002',
	      ]
        .map((origin) => origin.trim())
        .filter(Boolean);

function summarizeRequestCookies(request: NextRequest) {
  const cookies = request.cookies.getAll();
  const counts = new Map<string, number>();
  const conflicts = getSupabaseAuthCookieConflicts(
    cookies.map(({ name, value }) => ({ name, value }))
  );

  for (const cookie of cookies) {
    counts.set(cookie.name, (counts.get(cookie.name) ?? 0) + 1);
  }

  const names = Array.from(counts.keys()).sort();
  const duplicates = Array.from(counts.entries())
    .filter(([, count]) => count > 1)
    .map(([name, count]) => `${name}:${count}`);

  return {
    total: cookies.length,
    names,
    duplicates,
    klasseCtxCount: counts.get(TENANT_CONTEXT_COOKIE) ?? 0,
    supabaseCookieCount: names.filter(
      (name) =>
        name.startsWith('sb-') && !name.includes('code-verifier') &&
        (name.includes('auth-token') || name.includes('access-token') || name.includes('refresh-token'))
    ).length,
    supabaseConflicts: conflicts.map((conflict) => ({
      base_name: conflict.baseName,
      chunk_indexes: conflict.chunkIndexes,
    })),
  };
}

function logMiddlewareCookieState(event: string, request: NextRequest, details: Record<string, unknown> = {}) {
  const summary = summarizeRequestCookies(request);
  console.info(
    JSON.stringify({
      event,
      path: request.nextUrl.pathname,
      host: request.nextUrl.host,
      timestamp: new Date().toISOString(),
      cookie_total: summary.total,
      cookie_names: summary.names,
      cookie_duplicates: summary.duplicates,
      klasse_ctx_count: summary.klasseCtxCount,
      supabase_cookie_count: summary.supabaseCookieCount,
      supabase_cookie_conflicts: summary.supabaseConflicts,
      ...details,
    })
  );
}

function expireCookie(response: NextResponse, name: string, domain?: string) {
  response.cookies.set(name, '', {
    path: '/',
    maxAge: 0,
    httpOnly: false,
    secure: true,
    sameSite: 'lax',
    ...(domain ? { domain } : {}),
  });
}

function clearSupabaseCookieConflicts(request: NextRequest, response: NextResponse) {
  const cookies = request.cookies.getAll().map(({ name, value }) => ({ name, value }));
  const conflicts = getSupabaseAuthCookieConflicts(cookies);
  if (conflicts.length === 0) return;

  const domainCandidates = Array.from(
    new Set(
      [
        process.env.KLASSE_COOKIE_DOMAIN?.trim(),
        process.env.KLASSE_AUTH_COOKIE_DOMAIN?.trim(),
        request.nextUrl.hostname.endsWith('.klasse.ao') ? '.klasse.ao' : null,
      ].filter(Boolean) as string[]
    )
  );

  for (const conflict of conflicts) {
    expireCookie(response, conflict.baseName);
    for (const domain of domainCandidates) {
      expireCookie(response, conflict.baseName, domain);
    }
  }
}

async function isRateLimited(ip: string, limitKey: keyof typeof LIMITS, scope: MiddlewareScope) {
  const now = Date.now();
  const limit = LIMITS[limitKey];
  const redisEnabled = Boolean(UPSTASH_REDIS_REST_URL && UPSTASH_REDIS_REST_TOKEN);
  const key = `${ip}:${limitKey}`;

  if (redisEnabled) {
    try {
      const redisKey = `rl:${key}`;
      const encodedKey = encodeURIComponent(redisKey);
      const incrRes = await scope.fetch(`${UPSTASH_REDIS_REST_URL}/incr/${encodedKey}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${UPSTASH_REDIS_REST_TOKEN}`,
        },
      });

      if (incrRes.ok) {
        const incrJson = await incrRes.json() as { result?: number };
        const count = Number(incrJson?.result ?? 0);

        if (count === 1) {
          const ttlSeconds = Math.ceil(limit.windowMs / 1000);
          await scope.fetch(`${UPSTASH_REDIS_REST_URL}/expire/${encodedKey}/${ttlSeconds}`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${UPSTASH_REDIS_REST_TOKEN}`,
            },
          });
        }

        return count > limit.count;
      }
    } catch {
      scope.signal.throwIfAborted();
      // fallback para memória local caso Redis esteja indisponível
    }
  }

  const record = rateLimitMap.get(key) || { count: 0, lastReset: now };

  if (now - record.lastReset > limit.windowMs) {
    record.count = 1;
    record.lastReset = now;
  } else {
    record.count++;
  }

  rateLimitMap.set(key, record);
  return record.count > limit.count;
}

function isOperationalApiPath(pathname: string) {
  return (
    pathname.startsWith('/api/financeiro/') ||
    pathname.startsWith('/api/secretaria/') ||
    pathname.startsWith('/api/professor/') ||
    pathname.startsWith('/api/aluno/')
  );
}

function isApiPath(pathname: string) {
  return pathname.startsWith('/api/');
}

function resolveAllowedOrigin(request: NextRequest, origin: string | null) {
  if (!origin) return null;
  const allowed = new Set<string>([
    request.nextUrl.origin,
    ...CORS_ALLOWED_ORIGINS,
    ...LOCAL_ALLOWED_ORIGINS,
  ]);
  return allowed.has(origin) ? origin : null;
}

function applyCorsHeaders(response: NextResponse, allowedOrigin: string | null) {
  if (!allowedOrigin) return;
  response.headers.set('Access-Control-Allow-Origin', allowedOrigin);
  response.headers.set('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  response.headers.set('Access-Control-Allow-Headers', 'Authorization,Content-Type,X-Requested-With');
  response.headers.set('Access-Control-Allow-Credentials', 'true');
  response.headers.set('Vary', 'Origin');
}

function applySecurityHeaders(request: NextRequest, response: NextResponse) {
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'SAMEORIGIN');
  if (isRecoveryResponsePath(request.nextUrl.pathname)) {
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  } else {
    response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  }
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  response.headers.set('X-DNS-Prefetch-Control', 'off');
  if (request.nextUrl.protocol === 'https:') {
    response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function finalizeResponse(request: NextRequest, response: NextResponse, allowedOrigin: string | null) {
  clearSupabaseCookieConflicts(request, response);
  applyCorsHeaders(response, allowedOrigin);
  applySecurityHeaders(request, response);
  return response;
}

const PORTAL_RULES: Array<{ prefix: string; roles: string[] }> = [
  {
    prefix: '/admin',
    roles: ['admin', 'admin_escola', 'admin_secretaria', 'diretor', 'staff_admin', 'admin_financeiro', 'super_admin', 'global_admin', 'formacao_admin'],
  },
  {
    prefix: '/operacoes',
    roles: ['secretaria', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin', 'super_admin', 'global_admin'],
  },
  {
    prefix: '/secretaria',
    roles: ['secretaria', 'admin_secretaria', 'diretor', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin', 'super_admin', 'global_admin', 'formacao_secretaria', 'formacao_admin'],
  },
  {
    prefix: '/financeiro',
    roles: ['financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin', 'super_admin', 'global_admin', 'formacao_financeiro', 'formacao_admin'],
  },
  {
    prefix: '/professor',
    roles: ['professor', 'admin', 'admin_escola', 'staff_admin', 'super_admin', 'global_admin', 'formador'],
  },
  {
    prefix: '/aluno',
    roles: ['aluno', 'encarregado', 'formando'],
  },
  {
    prefix: '/agenda',
    roles: ['formador'],
  },
  {
    prefix: '/minhas-turmas',
    roles: ['formador'],
  },
  {
    prefix: '/honorarios',
    roles: ['formador'],
  },
  {
    prefix: '/dashboard',
    roles: ['formando'],
  },
  {
    prefix: '/meus-cursos',
    roles: ['formando'],
  },
  {
    prefix: '/pagamentos',
    roles: ['formando'],
  },
  {
    prefix: '/loja-cursos',
    roles: ['formando'],
  },
  {
    prefix: '/conquistas',
    roles: ['formando'],
  },
  {
    prefix: '/formacao',
    roles: ['formacao_admin', 'formacao_secretaria', 'formacao_financeiro', 'formador', 'formando'],
  },
];

function isLocalhostHost(host: string | null | undefined) {
  const normalized = String(host ?? "").trim().toLowerCase().split(":")[0];
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized.endsWith(".localhost");
}

function resolveCurrentAppOrigin(request: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    return request.nextUrl.origin;
  }

  const hostHeader = (request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (isLocalhostHost(hostHeader)) {
    return safeAbsoluteUrl(
      process.env.KLASSE_K12_LOCALHOST_ORIGIN,
      request.nextUrl.origin
    );
  }

  return request.nextUrl.origin;
}

function safeAbsoluteUrl(
  value: string | undefined,
  fallback: string
): string {
  const candidate = (value ?? "").trim();
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString();
      }
    } catch {
      // ignore invalid candidate and fallback below
    }
  }
  return fallback;
}

export function resolveUniversalLoginUrl(host?: string | null): string {
  if (process.env.NODE_ENV !== "production") {
    if (isLocalhostHost(host)) {
      return safeAbsoluteUrl(
        process.env.KLASSE_AUTH_LOCALHOST_URL,
        "http://localhost:3000/login"
      );
    }

    return safeAbsoluteUrl(
      process.env.KLASSE_AUTH_LOCAL_URL,
      "http://auth.lvh.me:3000/login"
    );
  }

  const configured = process.env.KLASSE_AUTH_URL?.trim();
  if (!configured) {
    throw new Error("Missing KLASSE_AUTH_URL in production");
  }

  return safeAbsoluteUrl(
    configured,
    configured
  );
}

function getLandingPathByContext(ctx: AuthContext): string {
  const escolaParam = ctx.tenantSlug || ctx.escolaId;

  if (ctx.tenantType === 'formacao') {
    if (ctx.role === 'formador') return '/agenda';
    if (ctx.role === 'formando') return '/dashboard';
    if (ctx.role === 'formacao_financeiro') return '/financeiro/dashboard';
    if (ctx.role === 'formacao_secretaria') return '/secretaria/catalogo-cursos';
    return '/admin/dashboard';
  }

  return getDefaultK12PortalPathForRole(ctx.role, escolaParam);
}

function isRedirectPath(pathname: string) {
  return pathname === '/redirect' || pathname === '/redirect/';
}

function isInternalPath(path: string) {
  return path.startsWith('/') && !path.startsWith('//') && !path.includes('://');
}

function resolveRequestedLoginReturnTo(request: NextRequest) {
  const requested = request.nextUrl.searchParams.get('redirect');
  if (!requested) return request.nextUrl.origin + '/redirect';

  try {
    const target = requested.startsWith('/')
      ? new URL(requested, request.nextUrl.origin)
      : new URL(requested);

    if (target.origin !== request.nextUrl.origin) return request.nextUrl.origin + '/redirect';
    if (isRedirectPath(target.pathname) || target.pathname === '/login') return request.nextUrl.origin + '/redirect';

    return target.toString();
  } catch {
    return request.nextUrl.origin + '/redirect';
  }
}

function pathRequiresK12Model(pathname: string): boolean {
  return (
    pathname.startsWith('/admin') ||
    pathname.startsWith('/operacoes') ||
    pathname.startsWith('/professor') ||
    pathname.startsWith('/aluno') ||
    pathname.startsWith('/secretaria') ||
    pathname.startsWith('/financeiro')
  );
}

function pathRequiresFormacaoModel(pathname: string): boolean {
  return (
    pathname.startsWith('/formacao') ||
    pathname.startsWith('/agenda') ||
    pathname.startsWith('/minhas-turmas') ||
    pathname.startsWith('/honorarios') ||
    pathname.startsWith('/meus-cursos') ||
    pathname.startsWith('/pagamentos') ||
    pathname.startsWith('/loja-cursos') ||
    pathname.startsWith('/conquistas')
  );
}

function resolveTenantContextCookieSecret() {
  return (
    process.env.KLASSE_CONTEXT_COOKIE_SECRET?.trim() ||
    process.env.AUTH_CONTEXT_COOKIE_SECRET?.trim() ||
    process.env.CRON_SECRET?.trim() ||
    process.env.AUTH_ADMIN_JOB_TOKEN?.trim() ||
    'dev-only-klasse-context-secret'
  );
}

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function signTenantContextPayload(payloadEncoded: string): Promise<string | null> {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.subtle) return null;
  const key = await cryptoApi.subtle.importKey(
    'raw',
    new TextEncoder().encode(resolveTenantContextCookieSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await cryptoApi.subtle.sign('HMAC', key, new TextEncoder().encode(payloadEncoded));
  return bytesToBase64Url(new Uint8Array(signature));
}

function hasLikelySupabaseSessionCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some(
      ({ name }) => isSupabaseSessionCookieName(name)
    );
}

function getCookieValues(request: NextRequest, name: string): string[] {
  const values = request.cookies.getAll(name).map((cookie) => cookie.value);
  const rawCookieHeader = request.headers.get('cookie') ?? '';

  for (const part of rawCookieHeader.split(';')) {
    const [rawName, ...rawValueParts] = part.trim().split('=');
    if (rawName === name && rawValueParts.length > 0) {
      values.push(rawValueParts.join('='));
    }
  }

  return values.filter((value, index, all) => value && all.indexOf(value) === index);
}

async function decodeTenantContextCookie(raw: string): Promise<TenantContextCookieCandidate | null> {
  const [payloadEncoded, signature] = raw.split('.');
  if (!payloadEncoded || !signature) return null;

  const expectedSignature = await signTenantContextPayload(payloadEncoded);
  if (!expectedSignature || expectedSignature !== signature) return null;

  try {
    const payloadJson = new TextDecoder().decode(base64UrlToBytes(payloadEncoded));
    const payload = JSON.parse(payloadJson) as TenantContextCookiePayload;
    const tenantType = normalizeTenantType(payload.tenant_type);

    if (!payload.uid || !payload.tenant_id || !tenantType || !payload.role || !payload.exp) return null;
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null;

    return {
      userId: payload.uid,
      tenantId: payload.tenant_id,
      escolaId: payload.tenant_id,
      tenantSlug: payload.tenant_slug ? String(payload.tenant_slug) : null,
      role: String(payload.role).trim().toLowerCase() || null,
      tenantType,
      issuedAt: Number(payload.iat ?? 0),
      expiresAt: Number(payload.exp ?? 0),
    };
  } catch {
    return null;
  }
}

async function decodeAuthContextFromTenantCookie(request: NextRequest): Promise<AuthContext | null> {
  const rawCookies = getCookieValues(request, TENANT_CONTEXT_COOKIE);
  if (rawCookies.length === 0) return null;

  const candidates = (
    await Promise.all(rawCookies.map((raw) => decodeTenantContextCookie(raw)))
  ).filter((candidate): candidate is TenantContextCookieCandidate => candidate !== null);
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => b.issuedAt - a.issuedAt || b.expiresAt - a.expiresAt);
  logMiddlewareCookieState('middleware_tenant_cookie_candidates', request, {
    raw_klasse_ctx_values: rawCookies.length,
    decoded_candidates: candidates.length,
    candidate_tenants: candidates.map((candidate) => ({
      tenant_id: candidate.tenantId,
      tenant_type: candidate.tenantType,
      role: candidate.role,
    })),
  });
  const { issuedAt: _issuedAt, expiresAt: _expiresAt, ...authContext } = candidates[0];
  return authContext;
}

function resolveAuthContextFromTenantCookie(request: NextRequest): Promise<AuthContext | null> {
  const scope = middlewareScopes.get(request);
  if (!scope) return decodeAuthContextFromTenantCookie(request);
  return scope.cookieContext ??= scope.step('signed_tenant_context', () => decodeAuthContextFromTenantCookie(request));
}

function hasTenantContextCookie(request: NextRequest): boolean {
  return getCookieValues(request, TENANT_CONTEXT_COOKIE).length > 0;
}

async function resolveAuthContext(request: NextRequest, response: NextResponse): Promise<AuthContext | null> {
  const cookieContext = await resolveAuthContextFromTenantCookie(request);
  if (cookieContext) return cookieContext;

  return resolveFreshAuthContext(request, response);
}

function resolveFreshAuthContext(request: NextRequest, response: NextResponse): Promise<AuthContext | null> {
  const scope = middlewareScopes.get(request);
  if (!scope) return loadFreshAuthContext(request, response);
  return scope.freshContext ??= scope.step('live_identity_membership', () => loadFreshAuthContext(request, response));
}

async function loadFreshAuthContext(request: NextRequest, response: NextResponse): Promise<AuthContext | null> {
  const supabase = createSupabaseClient(request, response);
  if (!supabase) return null;

  const resolved = await resolveDbAuthContext({
    supabase,
    preferredTenantType: null,
  });
  if (!resolved.hasSession) return null;

  return {
    userId: resolved.userId,
    role: resolved.role,
    tenantId: resolved.tenantId,
    escolaId: resolved.tenantId,
    tenantSlug: null,
    tenantType: resolved.tenantType as TenantType | null,
  };
}

function redirectToProductHost(
  request: NextRequest,
  target: Exclude<ProductContext, 'unknown' | 'landing'>,
  pathname: string
) {
  const redirectUrl = buildProductRedirectUrl({
    requestUrl: request.nextUrl,
    targetProduct: target,
    pathname,
    localK12Origin: process.env.KLASSE_K12_LOCAL_ORIGIN ?? 'http://app.lvh.me:3001',
    localFormacaoOrigin: process.env.KLASSE_FORMACAO_LOCAL_ORIGIN ?? 'http://formacao.lvh.me:3002',
  });
  const sameDestination =
    redirectUrl.protocol === request.nextUrl.protocol &&
    redirectUrl.hostname === request.nextUrl.hostname &&
    redirectUrl.port === request.nextUrl.port &&
    redirectUrl.pathname === request.nextUrl.pathname &&
    redirectUrl.search === request.nextUrl.search;
  if (sameDestination) {
    const headers = new Headers(request.headers);
    headers.delete(VERIFIED_IDENTITY_HEADER);
    return NextResponse.next({ request: { headers } });
  }
  return NextResponse.redirect(redirectUrl);
}

function createForbiddenResponse(baseResponse: NextResponse, isApi: boolean, pathname?: string) {
  // Preserve the school boundary: only normalize the response of the guarded
  // teacher reset route, never let a denied request reach the handler.
  if (isApi && pathname && /^\/api\/escolas\/[^/]+\/professores\/[^/]+\/reset-password\/?$/.test(pathname)) {
    const requestId = crypto.randomUUID();
    const code = 'RESET_ACTOR_FORBIDDEN';
    const status = 403;
    console.warn('TEACHER_PASSWORD_RESET_FAILED', { requestId, code, status, phase: 'middleware' });
    const denied = NextResponse.json({
      ok: false, error: 'Sem permissão para redefinir a senha.', code, requestId,
    }, {
      status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Correlation-ID': requestId },
    });
    applyResponseCookies(baseResponse, denied);
    return denied;
  }
  const denied = isApi
    ? NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    : new NextResponse('Forbidden', { status: 403 });
  applyResponseCookies(baseResponse, denied);
  return denied;
}

function redirectToCentralAuth(request: NextRequest, baseResponse: NextResponse) {
  const loginUrl = new URL(
    resolveUniversalLoginUrl(request.headers.get('x-forwarded-host') ?? request.headers.get('host'))
  );
  const hasStaleContextHint = hasTenantContextCookie(request) || hasLikelySupabaseSessionCookie(request);
  const canonicalReturnTo =
    process.env.NODE_ENV !== 'production'
      ? new URL(
          `${request.nextUrl.pathname}${request.nextUrl.search}`,
          resolveCurrentAppOrigin(request)
        ).toString()
      : request.nextUrl.href;
  loginUrl.searchParams.set('redirect', canonicalReturnTo);
  if (hasStaleContextHint) {
    loginUrl.searchParams.set('error', 'context');
  }
  const redirectResponse = NextResponse.redirect(loginUrl);
  applyResponseCookies(baseResponse, redirectResponse);
  return redirectResponse;
}

function createSupabaseClient(request: NextRequest, response: NextResponse) {
  return createMiddlewareSupabaseClient({
    request,
    response,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    cookieDomain: process.env.KLASSE_COOKIE_DOMAIN?.trim() || process.env.KLASSE_AUTH_COOKIE_DOMAIN?.trim(),
    cookieSameSite: process.env.KLASSE_COOKIE_SAMESITE ?? process.env.KLASSE_AUTH_COOKIE_SAMESITE ?? 'lax',
    nodeEnv: process.env.NODE_ENV,
    signal: middlewareScopes.get(request)?.signal,
    observeFetch: middlewareScopes.get(request)?.observeFetch,
  });
}

function applyResponseCookies(source: NextResponse, target: NextResponse) {
  source.cookies.getAll().forEach(({ name, value, ...options }) => {
    target.cookies.set(name, value, options);
  });
}

function expireAuthCookiesFromRequest(request: NextRequest, response: NextResponse) {
  const cookieNames = Array.from(new Set(request.cookies.getAll().map((cookie) => cookie.name)));
  const domainCandidates = Array.from(
    new Set(
      [
        process.env.KLASSE_COOKIE_DOMAIN?.trim(),
        process.env.KLASSE_AUTH_COOKIE_DOMAIN?.trim(),
        request.nextUrl.hostname.endsWith('.klasse.ao') ? '.klasse.ao' : null,
      ].filter(Boolean) as string[]
    )
  );

  for (const name of cookieNames) {
    if (name !== TENANT_CONTEXT_COOKIE && !name.startsWith('sb-')) continue;

    response.cookies.set(name, '', {
      path: '/',
      maxAge: 0,
      httpOnly: false,
      secure: request.nextUrl.protocol === 'https:',
      sameSite: 'lax',
    });

    for (const domain of domainCandidates) {
      response.cookies.set(name, '', {
        path: '/',
        maxAge: 0,
        httpOnly: false,
        secure: request.nextUrl.protocol === 'https:',
        sameSite: 'lax',
        domain,
      });
    }
  }
}

function isRefreshTokenNotFoundError(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? String((error as { code?: unknown }).code ?? '') : '';
  const message = 'message' in error ? String((error as { message?: unknown }).message ?? '') : '';
  return code === 'refresh_token_not_found' || message.toLowerCase().includes('refresh token not found');
}

function redirectToCentralAuthAfterCookieReset(request: NextRequest, baseResponse: NextResponse) {
  logMiddlewareCookieState('middleware_refresh_token_not_found', request, {
    recovery: 'clear_auth_cookies_and_redirect_to_auth',
  });
  expireAuthCookiesFromRequest(request, baseResponse);
  const redirectResponse = redirectToCentralAuth(request, baseResponse);
  applyResponseCookies(baseResponse, redirectResponse);
  return redirectResponse;
}

async function resolveEscolaSlugMapping(
  request: NextRequest,
  response: NextResponse,
  escolaParam: string,
  authContext?: AuthContext | null
) {
  const cacheKey = escolaParam.toLowerCase();
  const cached = escolaSlugCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  if (authContext?.escolaId) {
    const tenantSlug = authContext.tenantSlug?.trim() || null;
    const matchesCurrentTenant =
      String(escolaParam) === String(authContext.escolaId) ||
      (tenantSlug ? cacheKey === tenantSlug.toLowerCase() : false);

    if (matchesCurrentTenant) {
      const entry = {
        id: String(authContext.escolaId),
        slug: tenantSlug ?? String(authContext.escolaId),
        expiresAt: Date.now() + ESCOLA_SLUG_TTL_MS,
      };
      escolaSlugCache.set(`id:${entry.id}`, entry);
      escolaSlugCache.set(`slug:${entry.slug.toLowerCase()}`, entry);
      escolaSlugCache.set(cacheKey, entry);
      return entry;
    }
  }

  const supabase = createSupabaseClient(request, response);
  if (!supabase) return null;

  const resolved = await resolveEscolaParam(supabase, escolaParam);
  if (!resolved.escolaId || !resolved.slug) return null;

  const entry = { id: resolved.escolaId, slug: resolved.slug, expiresAt: Date.now() + ESCOLA_SLUG_TTL_MS };
  escolaSlugCache.set(`id:${resolved.escolaId}`, entry);
  escolaSlugCache.set(`slug:${resolved.slug.toLowerCase()}`, entry);
  escolaSlugCache.set(cacheKey, entry);

  return entry;
}

const MIDDLEWARE_RESPONSE_BUDGET_MS = 10_000;

type Stage = { name: string; ms: number; outcome: string };
class MiddlewareScope {
  readonly controller = new AbortController();
  readonly signal = this.controller.signal;
  readonly started = performance.now();
  readonly stages: Stage[] = [];
  readonly pending = new Map<number, { name: string; start: number }>();
  private sequence = 0;
  cookieContext?: Promise<AuthContext | null>;
  freshContext?: Promise<AuthContext | null>;
  verifiedIdentity: PasswordRotationStatus['verifiedIdentity'] = null;
  tenantContext: AuthContext | null = null;
  async step<T>(name: string, work: () => Promise<T>): Promise<T> {
    this.signal.throwIfAborted();
    const id = ++this.sequence;
    const start = performance.now();
    this.pending.set(id, { name, start });
    let outcome = 'ok';
    try {
      const result = await work();
      this.signal.throwIfAborted();
      if (result instanceof Response && !result.ok) outcome = 'http_' + result.status;
      return result;
    } catch (error) {
      outcome = this.signal.aborted ? 'aborted' : 'error';
      throw error;
    } finally {
      this.pending.delete(id);
      if (this.stages.length < 32) this.stages.push({ name, ms: Math.round(performance.now() - start), outcome });
    }
  }
  observeFetch = (base: typeof fetch): typeof fetch => (input, init) => {
    const raw = input instanceof Request ? input.url : String(input);
    const path = new URL(raw).pathname;
    const name = path === '/auth/v1/token' ? 'auth.refresh' :
      path === '/auth/v1/user' ? 'auth.user' :
      path === '/rest/v1/rpc/klasse_password_rotation_status' ? 'db.password_rotation' :
      path === '/rest/v1/profiles' ? 'db.profile' :
      path === '/rest/v1/escola_users' ? 'db.memberships' :
      path === '/rest/v1/escolas' ? 'db.school' :
      path.startsWith('/incr/') || path.startsWith('/expire/') ? 'redis.rate_limit' : 'upstream.other';
    return this.step(name, () => base(input, init));
  };
  fetch: typeof fetch = this.observeFetch((input, init) => {
    const supplied = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const signal = supplied ? AbortSignal.any([this.signal, supplied]) : this.signal;
    return globalThis.fetch(input, { ...init, signal });
  });
  report(status: number, timedOut = false) {
    const ms = Math.round(performance.now() - this.started);
    if (!timedOut && ms < 1000 && status < 500) return;
    const pending = Array.from(this.pending.values(), p => ({ name: p.name, ms: Math.round(performance.now() - p.start), outcome: 'pending' }));
    console.warn(JSON.stringify({ event: 'middleware_request_timing', status, ms, timedOut, stages: this.stages, pending }));
  }
}
const middlewareScopes = new WeakMap<NextRequest, MiddlewareScope>();

function unavailableResponse(request: NextRequest, response: NextResponse) {
  const headers = { 'Cache-Control': 'private, no-store', 'Retry-After': '30' };
  // Do not replay POST or retain recovery tokens in query strings.
  const safePath = request.method === 'GET' && !request.nextUrl.pathname.startsWith('//') && !request.nextUrl.pathname.includes('\\') ? request.nextUrl.pathname : '/';
  const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const retry = safePath.replace(/[&<>"']/g, char => escapes[char] ?? '');
  const html = '<!doctype html><html lang="pt"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KLASSE — Serviço temporariamente indisponível</title><style>body{font:16px system-ui,sans-serif;background:#f8fafc;color:#0f172a;margin:0;min-height:100vh;display:grid;place-items:center}main{box-sizing:border-box;max-width:480px;margin:24px;padding:32px;background:white;border:1px solid #e2e8f0;border-radius:12px}strong{color:#1F6B3B;letter-spacing:.08em}h1{font-size:24px;color:#1F6B3B}p{line-height:1.6}a{display:inline-block;padding:12px 20px;background:#E3B23C;color:#020617;border-radius:12px;font-weight:600;text-decoration:none}</style></head><body><main><strong>KLASSE</strong><h1>Serviço temporariamente indisponível</h1><p>Não foi possível confirmar o acesso neste momento. Aguarde alguns instantes e tente novamente.</p><p>Se estava a efectuar uma operação, confirme o seu estado antes de a repetir.</p><a href="' + (retry.startsWith('//') ? '/' : retry) + '">Tentar novamente</a></main></body></html>';
  const unavailable = isApiPath(request.nextUrl.pathname)
    ? NextResponse.json({ error: 'AUTHORIZATION_UNAVAILABLE' }, { status: 503, headers })
    : new NextResponse(html, { status: 503, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
  applyResponseCookies(response, unavailable);
  const final = finalizeResponse(request, unavailable, resolveAllowedOrigin(request, request.headers.get('origin')));
  final.headers.set('Referrer-Policy', 'no-referrer');
  final.headers.set('X-Robots-Tag', 'noindex, nofollow');
  final.headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  return final;
}

export async function middleware(request: NextRequest) {
  // The internal identity header is middleware-issued only: strip any
  // inbound value before anything can reach a handler.
  const sanitizedHeaders = new Headers(request.headers);
  sanitizedHeaders.delete(VERIFIED_IDENTITY_HEADER);
  const response = NextResponse.next({ request: { headers: sanitizedHeaders } });
  const scope = new MiddlewareScope();
  middlewareScopes.set(request, scope);
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const abort = () => scope.controller.abort(request.signal.reason);
  request.signal.addEventListener('abort', abort, { once: true });
  if (request.signal.aborted) abort();
  try {
    const result = await Promise.race([
      runMiddleware(request, response, scope),
      new Promise<NextResponse>((resolve) => {
        deadline = setTimeout(() => {
          timedOut = true;
          scope.report(503, true);
          console.warn('[middleware] response budget exceeded');
          resolve(unavailableResponse(request, response));
          scope.controller.abort();
        }, MIDDLEWARE_RESPONSE_BUDGET_MS);
      }),
    ]);
    if (!timedOut) scope.report(result.status);
    return result;
  } catch (error) {
    if (scope.signal.aborted) return unavailableResponse(request, response);
    throw error;
  } finally {
    if (deadline !== undefined) clearTimeout(deadline);
    request.signal.removeEventListener('abort', abort);
    scope.controller.abort();
    // Keep the weakly keyed scope until the request is collected.
  }
}

/**
 * Response that reaches a handler: inbound identity header always removed,
 * replaced only by a fresh signed header for the identity the rotation RPC
 * validated in this request. Tenant/role ride along only when the signed
 * tenant context belongs to that same user; handler authorization stays
 * fresh regardless.
 */
async function passThroughToHandler(
  request: NextRequest,
  response: NextResponse,
  scope: MiddlewareScope,
  tenantContext?: AuthContext | null,
  rewriteUrl?: URL,
): Promise<NextResponse> {
  const headers = new Headers(request.headers);
  headers.delete(VERIFIED_IDENTITY_HEADER);
  const identity = scope.verifiedIdentity;
  const secret = resolveVerifiedIdentitySecret();
  if (identity && secret) {
    tenantContext ??= scope.tenantContext;
    const sameTenantUser = tenantContext?.userId === identity.userId;
    const encoded = await encodeVerifiedIdentityHeader({
      userId: identity.userId,
      email: identity.email,
      tenantId: sameTenantUser ? tenantContext?.tenantId ?? null : null,
      role: sameTenantUser ? tenantContext?.role ?? null : null,
      tokenFingerprint: identity.tokenFingerprint,
    }, secret);
    if (encoded) headers.set(VERIFIED_IDENTITY_HEADER, encoded);
  }
  const next = rewriteUrl
    ? NextResponse.rewrite(rewriteUrl, { request: { headers } })
    : NextResponse.next({ request: { headers } });
  applyResponseCookies(response, next);
  return next;
}

async function runMiddleware(request: NextRequest, response: NextResponse, scope: MiddlewareScope) {
  const { pathname } = request.nextUrl;
  // Public recovery shell/assets must not trigger refresh, cookie cleanup or tenant resolution.
  // The POST endpoint still verifies the token/session and same-origin proof.
  if (isPublicRecoveryResource(pathname, request.method)) {
    applySecurityHeaders(request, response);
    return response;
  }
  const host = (request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  // Public institutional pages never consume a browser session or resolve a private tenant.
  if (isPublicSchoolPageRequest(pathname, request.method)) {
    applySecurityHeaders(request, response);
    return response;
  }

  // Exact public QR verification never consumes even a locked/stale portal
  // session. Retain the public throttle, CORS and security headers.
  // The private /notas route does NOT match this exception.
  if (isPublicPautaVerificationRequest(pathname, request.method)) {
    const origin = request.headers.get('origin');
    const cors = resolveAllowedOrigin(request, origin);
    if (pathname.startsWith('/api/') && origin && !cors) {
      return finalizeResponse(request, NextResponse.json({ error: 'Origin not allowed' }, { status: 403 }), null);
    }
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0] ?? '127.0.0.1';
    if (await isRateLimited(ip, 'PUBLIC', scope)) {
      return finalizeResponse(request, NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 }), cors);
    }
    return finalizeResponse(request, await passThroughToHandler(request, response, scope, null), cors);
  }

  // Before any signed tenant-cookie fast path or service-backed handler.
  // Internal jobs use their own secret and do not represent a browser user.
  if (request.method !== 'OPTIONS' && !isPublicAdmissionApiRequest(pathname, request.method) &&
      !isPasswordRotationExemptPath(pathname) &&
      !pathname.startsWith('/api/jobs/')) {
    const hasCookie = hasLikelySupabaseSessionCookie(request);
    const authorization = request.headers.get('authorization');
    if (hasCookie || authorization) {
      const cors = resolveAllowedOrigin(request, request.headers.get('origin'));
      try {
        const state = await scope.step('password_rotation', async () => {
          return await checkPasswordRotationRequest({
          hasAuthCookie: hasCookie,
          cookieClient: hasCookie ? createSupabaseClient(request, response) : null,
          authorization,
          supabaseUrl: process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL,
          supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
          requestFetch: scope.fetch,
          });
        });
        scope.verifiedIdentity = state?.verifiedIdentity ?? null;
        if (state && passwordRotationBlocked(state)) {
          const dest = state.required
            ? new URL(passwordRotationRecoveryPath(state), request.nextUrl.origin)
            : new URL('/logout', resolveUniversalLoginUrl(host));
          const denied = pathname.startsWith('/api/')
            ? NextResponse.json(state.required ? { ok: false, error: 'Actualize a sua palavra-passe.', code: 'PASSWORD_ROTATION_REQUIRED' } : { ok: false, error: 'A sessão expirou. Entre novamente.', code: 'SESSION_REVOKED' }, { status: state.required ? 403 : 401 })
            : NextResponse.redirect(dest, 303);
          applyResponseCookies(response, denied);
          denied.headers.set('Cache-Control', 'private, no-store');
          return finalizeResponse(request, denied, cors);
        }
      } catch (error) {
        // Invalid/expired cookie recovery must not create a login loop.
        if (error instanceof Error && (error.message === 'PASSWORD_ROTATION_SESSION_UNAVAILABLE' || isRefreshTokenNotFoundError(error))) {
          if (pathname.startsWith('/api/')) return finalizeResponse(request, NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401 }), cors);
          return finalizeResponse(request, redirectToCentralAuthAfterCookieReset(request, response), cors);
        }
        return unavailableResponse(request, response);
      }
    }
  }

  // Força redirecionamento imediato para Central Auth se acessar /login local
  if (pathname === '/login' || pathname === '/login/') {
    // A signed tenant cookie can outlive the account that created it.
    // Only a live identity can skip login; never reuse the old return URL.
    const fresh = await resolveFreshAuthContext(request, response).catch(() => null);
    if (fresh?.role && fresh.tenantId) {
      const dest = getLandingPathByContext(fresh);
      if (isInternalPath(dest) && !isRedirectPath(dest)) {
        const redirected = NextResponse.redirect(new URL(dest, request.nextUrl.origin), 303);
        redirected.headers.set('Cache-Control', 'private, no-store');
        applyResponseCookies(response, redirected);
        return redirected;
      }
    }

    console.info(`[Middleware:Web] Intercepted ${pathname} for host ${host}. Redirecting to Central Auth.`);
    const centralLogin = new URL(resolveUniversalLoginUrl(host));
    centralLogin.searchParams.set('redirect', resolveRequestedLoginReturnTo(request));
    const redirectResponse = NextResponse.redirect(centralLogin);
    applyResponseCookies(response, redirectResponse);
    return redirectResponse;
  }

  if (isRedirectPath(pathname)) {
    try {
      const freshRedirectContext = await resolveFreshAuthContext(request, response);
      if (freshRedirectContext) {
        logMiddlewareCookieState('middleware_redirect_fresh_context', request, {
          user_id: freshRedirectContext.userId,
          tenant_id: freshRedirectContext.tenantId,
          tenant_type: freshRedirectContext.tenantType,
          role: freshRedirectContext.role,
        });
        const dest = getLandingPathByContext(freshRedirectContext);
        if (isInternalPath(dest) && !isRedirectPath(dest)) {
          console.info(
            JSON.stringify({
              event: 'redirect_fast_path_used',
              path: pathname,
              destination: dest,
              tenant_type: freshRedirectContext.tenantType,
              role: freshRedirectContext.role,
              timestamp: new Date().toISOString(),
            })
          );
          const redirectResponse = NextResponse.redirect(new URL(dest, request.nextUrl.origin));
      applyResponseCookies(response, redirectResponse);
      return redirectResponse;
        }
      }

      console.info(
        JSON.stringify({
          event: 'redirect_fast_path_miss',
          path: pathname,
          reason:
            hasTenantContextCookie(request) || hasLikelySupabaseSessionCookie(request)
              ? 'stale_or_unresolved_session'
              : 'context_unavailable',
          timestamp: new Date().toISOString(),
        })
      );
      logMiddlewareCookieState('middleware_redirect_fast_path_miss_cookies', request, {
        reason:
          hasTenantContextCookie(request) || hasLikelySupabaseSessionCookie(request)
            ? 'stale_or_unresolved_session'
            : 'context_unavailable',
      });
    } catch (error) {
      if (isRefreshTokenNotFoundError(error)) {
        return finalizeResponse(request, redirectToCentralAuthAfterCookieReset(request, response), resolveAllowedOrigin(request, request.headers.get('origin')));
      }
      throw error;
    }
  }

  const productContext = detectProductContextFromHostname(request.headers.get('host'));
  const apiPath = isApiPath(pathname);
  const origin = request.headers.get('origin');
  const allowedOrigin = resolveAllowedOrigin(request, origin);
  
  // Obtém o IP de forma segura para o TypeScript e compatível com Edge/Vercel
  const forwardedFor = request.headers.get('x-forwarded-for');
  const ip = forwardedFor ? forwardedFor.split(',')[0] : '127.0.0.1';

  if (apiPath && request.method === 'OPTIONS') {
    if (origin && !allowedOrigin) {
      return finalizeResponse(
        request,
        NextResponse.json({ error: 'Origin not allowed' }, { status: 403 }),
        null
      );
    }
    return finalizeResponse(request, new NextResponse(null, { status: 204 }), allowedOrigin);
  }

  if (apiPath && origin && !allowedOrigin) {
    return finalizeResponse(
      request,
      NextResponse.json({ error: 'Origin not allowed' }, { status: 403 }),
      null
    );
  }

  // 1. Rate Limiting para Endpoints Críticos (STRICT)
  if (
    pathname.startsWith('/api/escolas/create') || 
    pathname.startsWith('/api/auth/login') ||
    pathname.startsWith('/api/alunos/ativar-acesso')
  ) {
    if (await isRateLimited(ip, 'STRICT', scope)) {
      return finalizeResponse(
        request,
        new NextResponse(
          JSON.stringify({ error: 'Too many requests. Please try again later.' }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        ),
        allowedOrigin
      );
    }
  }

  // 2. Rate Limiting para Acesso Público (PUBLIC)
  if (
    pathname.startsWith('/api/public/documentos') ||
    pathname.startsWith('/documentos/pauta/') ||
    pathname.startsWith('/api/public/admissoes')
  ) {
    const isSubmission = pathname.endsWith('/candidatar');
    const limitTier = isSubmission ? 'STRICT' : 'PUBLIC';

    if (await isRateLimited(ip, limitTier, scope)) {
      return finalizeResponse(
        request,
        new NextResponse(
          JSON.stringify({ error: 'Too many requests. Please try again later.' }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        ),
        allowedOrigin
      );
    }
  }

  // Bound traffic to missing teacher pages without limiting valid navigation.
  const professorSuffix = pathname.match(/^\/escola\/[^/]+(\/professor(?:\/.*)?)$/)?.[1]
    ?? (pathname === '/professor' || pathname.startsWith('/professor/') ? pathname : null);
  if (professorSuffix && !isProfessorPagePath(professorSuffix) && await isRateLimited(ip, 'PUBLIC', scope)) {
    return finalizeResponse(request, new NextResponse(null, { status: 429 }), allowedOrigin);
  }

  // 3. Rate Limiting para APIs operacionais (OPERATIONAL)
  if (isOperationalApiPath(pathname)) {
    if (await isRateLimited(ip, 'OPERATIONAL', scope)) {
      return finalizeResponse(
        request,
        new NextResponse(
          JSON.stringify({ error: 'Too many requests. Please try again later.' }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        ),
        allowedOrigin
      );
    }
  }

  const fastAuthContext = await resolveAuthContextFromTenantCookie(request);

  const escolaMatch = pathname.match(/^\/(api\/)?escolas?\/([^/]+)(\/.*)?$/);
  if (escolaMatch) {
    const isApi = Boolean(escolaMatch[1]);
    const isPlural = pathname.includes('/escolas/');
    const escolaParam = escolaMatch[2];
    const suffix = escolaMatch[3] ?? '';

    if (escolaParam !== 'suspensa') {
      const resolved = await scope.step('school_resolution', () => resolveEscolaSlugMapping(request, response, escolaParam, fastAuthContext));
      if (resolved) {
        let tenant: AuthContext | null = null;
        try {
          tenant = fastAuthContext ?? await resolveAuthContext(request, response);
        } catch (error) {
          if (isRefreshTokenNotFoundError(error)) {
            return finalizeResponse(request, redirectToCentralAuthAfterCookieReset(request, response), allowedOrigin);
          }
          throw error;
        }
        if (!tenant) {
          if (!isApi) {
            console.info(
              JSON.stringify({
                event: 'redirect_decision',
                path: pathname,
                hasSession: false,
                timestamp: new Date().toISOString(),
              })
            );
            return finalizeResponse(request, redirectToCentralAuth(request, response), allowedOrigin);
          }
          return finalizeResponse(request, createForbiddenResponse(response, isApi, pathname), allowedOrigin);
        }

        scope.tenantContext = tenant;
        if (tenant.role !== 'global_admin') {
          if (!tenant.escolaId || tenant.escolaId !== resolved.id) {
            return finalizeResponse(request, createForbiddenResponse(response, isApi, pathname), allowedOrigin);
          }
        }

        // The old Admin entry remains an alias for the operational composite
        // roles, but not for the pedagogical legacy administrators.
        if (!isApi && (suffix==="/admin/dashboard"||suffix==="/admin/dashboard/") &&
            (tenant.role==="admin_financeiro"||tenant.role==="admin_secretaria")) {
          const fresh=await resolveFreshAuthContext(request,response);
          if (!fresh || fresh.escolaId!==resolved.id || fresh.role!==tenant.role)
            return finalizeResponse(request,createForbiddenResponse(response,false),allowedOrigin);
          const dest=request.nextUrl.clone();
          dest.pathname=`/escola/${resolved.slug}/operacoes/dashboard`;
          const redirected=NextResponse.redirect(dest,307);
          applyResponseCookies(response,redirected);
          return finalizeResponse(request,redirected,allowedOrigin);
        }

        // The cookie selects a route; the director layout still checks the
        // live institutional RPC on every server render. Do not admit a
        // director to generic admin, finance or operations pages.
        if (!isApi && (isDirectorRole(tenant.role) || suffix === "/direccao" || suffix.startsWith("/direccao/"))) {
          const fresh = await resolveFreshAuthContext(request, response);
          if (!fresh || fresh.escolaId !== resolved.id ||
              (isDirectorRole(tenant.role) && !isDirectorRole(fresh.role)) ||
              (isDirectorRole(fresh.role) && !isDirectorSchoolPath(suffix,fresh.role)) ||
              (!isDirectorRole(fresh.role) && suffix.startsWith("/direccao"))) {
            return finalizeResponse(request, createForbiddenResponse(response, false), allowedOrigin);
          }
          const directorArea = directorRouteAlias(suffix, fresh.role);
          if (isDirectorRole(fresh.role) && directorArea !== null) {
            // Every alias enters the same live institutional guard. Never enter
            // a legacy administrator layout or elevate its role.
            const target=request.nextUrl.clone();
            target.pathname=`/escola/${resolved.id}/direccao`;
            rewriteDirectorQuery(target.searchParams, directorArea);
            const classDetail=suffix.match(/^\/operacoes\/classes\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i);
            if(directorArea==="classes"&&classDetail)target.searchParams.set("classe",classDetail[1]);
            const rewrite=await passThroughToHandler(request,response,scope,fresh,target);
            return finalizeResponse(request,rewrite,allowedOrigin);
          }
        }

        if (isEscolaUuid(escolaParam) && !isApi && resolved.slug !== escolaParam) {
          const redirectUrl = request.nextUrl.clone();
          // UI is always singular /escola
          redirectUrl.pathname = `/escola/${resolved.slug}${suffix}`;
          const redirectResponse = NextResponse.redirect(redirectUrl, 301);
          applyResponseCookies(response, redirectResponse);
          return finalizeResponse(request, redirectResponse, allowedOrigin);
        }

        if (!isEscolaUuid(escolaParam)) {
          const rewrittenUrl = request.nextUrl.clone();
          const apiPrefix = isPlural ? '/api/escolas' : '/api/escola';
          const prefix = isApi ? apiPrefix : '/escola';
          rewrittenUrl.pathname = `${prefix}/${resolved.id}${suffix}`;
          const rewriteResponse = await passThroughToHandler(request, response, scope, tenant, rewrittenUrl);
          return finalizeResponse(request, rewriteResponse, allowedOrigin);
        }
      }
    }
  }

  const portalRule = PORTAL_RULES.find((rule) => pathname.startsWith(rule.prefix));
  if (!portalRule) return finalizeResponse(request, await passThroughToHandler(request, response, scope, fastAuthContext), allowedOrigin);

  let authContext: AuthContext | null = null;
  try {
    authContext = fastAuthContext ?? await resolveAuthContext(request, response);
  } catch (error) {
    if (isRefreshTokenNotFoundError(error)) {
      return finalizeResponse(request, redirectToCentralAuthAfterCookieReset(request, response), allowedOrigin);
    }
    throw error;
  }
  if (!authContext?.role) {
    console.info(
      JSON.stringify({
        event: 'redirect_decision',
        path: pathname,
        hasSession: false,
        timestamp: new Date().toISOString(),
      })
    );
    logAuthEvent({
      action: 'resolve_context_failed',
      route: pathname,
      user_id: authContext?.userId ?? null,
      tenant_id: authContext?.escolaId ?? null,
      tenant_type: authContext?.tenantType ?? null,
      details: { reason: 'role_not_resolved' },
    });
    return finalizeResponse(request, redirectToCentralAuth(request, response), allowedOrigin);
  }

  if (
    productContext === 'formacao' &&
    pathRequiresK12Model(pathname)
  ) {
    if (apiPath) {
      logAuthEvent({
        action: 'deny',
        route: pathname,
        user_id: authContext.userId,
        tenant_id: authContext.escolaId,
        tenant_type: authContext.tenantType,
        details: { reason: 'k12_path_on_formacao_host' },
      });
      return finalizeResponse(request, createForbiddenResponse(response, true), allowedOrigin);
    }
    logAuthEvent({
      action: 'redirect',
      route: pathname,
      user_id: authContext.userId,
      tenant_id: authContext.escolaId,
      tenant_type: authContext.tenantType,
      details: { target_product: 'k12' },
    });
    return finalizeResponse(
      request,
      redirectToProductHost(request, 'k12', getLandingPathByContext(authContext)),
      allowedOrigin
    );
  }

  if (
    productContext === 'k12' &&
    pathRequiresFormacaoModel(pathname)
  ) {
    if (apiPath) {
      logAuthEvent({
        action: 'deny',
        route: pathname,
        user_id: authContext.userId,
        tenant_id: authContext.escolaId,
        tenant_type: authContext.tenantType,
        details: { reason: 'formacao_path_on_k12_host' },
      });
      return finalizeResponse(request, createForbiddenResponse(response, true), allowedOrigin);
    }
    logAuthEvent({
      action: 'redirect',
      route: pathname,
      user_id: authContext.userId,
      tenant_id: authContext.escolaId,
      tenant_type: authContext.tenantType,
      details: { target_product: 'formacao' },
    });
    return finalizeResponse(
      request,
      redirectToProductHost(request, 'formacao', getLandingPathByContext(authContext)),
      allowedOrigin
    );
  }

  const tenantType = authContext.tenantType ?? 'k12';
  if (tenantType === 'formacao' && pathRequiresK12Model(pathname)) {
    logAuthEvent({
      action: 'redirect',
      route: pathname,
      user_id: authContext.userId,
      tenant_id: authContext.escolaId,
      tenant_type: authContext.tenantType,
      details: { reason: 'tenant_type_formacao_on_k12_path', target_product: 'formacao' },
    });
    return finalizeResponse(
      request,
      redirectToProductHost(request, 'formacao', getLandingPathByContext(authContext)),
      allowedOrigin
    );
  }

  if (tenantType === 'k12' && pathRequiresFormacaoModel(pathname)) {
    logAuthEvent({
      action: 'redirect',
      route: pathname,
      user_id: authContext.userId,
      tenant_id: authContext.escolaId,
      tenant_type: authContext.tenantType,
      details: { reason: 'tenant_type_k12_on_formacao_path', target_product: 'k12' },
    });
    return finalizeResponse(
      request,
      redirectToProductHost(request, 'k12', getLandingPathByContext(authContext)),
      allowedOrigin
    );
  }

  if (
    productContext !== 'unknown' &&
    productContext !== 'landing' &&
    authContext.role &&
    !isRoleAllowedForProduct(authContext.role, productContext)
  ) {
    logAuthEvent({
      action: 'deny',
      route: pathname,
      user_id: authContext.userId,
      tenant_id: authContext.escolaId,
      tenant_type: authContext.tenantType,
      details: { reason: 'product_context_role_mismatch', productContext },
    });
    const deniedUrl = request.nextUrl.clone();
    deniedUrl.pathname = getLandingPathByContext(authContext);
    return finalizeResponse(request, NextResponse.redirect(deniedUrl), allowedOrigin);
  }

  if (!portalRule.roles.includes(String(authContext.role)) &&
      !isFinanceiroReceiptPrintRequest(pathname, request.method, authContext.role)) {
    logAuthEvent({
      action: 'deny',
      route: pathname,
      user_id: authContext.userId,
      tenant_id: authContext.escolaId,
      tenant_type: authContext.tenantType,
      details: { reason: 'portal_rule_role_mismatch', role: authContext.role },
    });
    const deniedUrl = request.nextUrl.clone();
    deniedUrl.pathname = getLandingPathByContext(authContext);
    return finalizeResponse(request, NextResponse.redirect(deniedUrl), allowedOrigin);
  }

  // Canonicalize only known teacher pages, after session, product and role checks.
  // Never redirect an unknown URL to a working page or derive a tenant from query input.
  if ((request.method === 'GET' || request.method === 'HEAD') && isProfessorPagePath(pathname)) {
    const destination = authContext.escolaId
      ? resolveLegacyProfessorPath(pathname, authContext.tenantSlug || authContext.escolaId)
      : null;
    if (!destination) return finalizeResponse(request, createForbiddenResponse(response, false), allowedOrigin);
    const url = request.nextUrl.clone();
    url.pathname = destination;
    const redirected = NextResponse.redirect(url, 307);
    applyResponseCookies(response, redirected);
    redirected.headers.set('Cache-Control', 'private, no-store');
    return finalizeResponse(request, redirected, allowedOrigin);
  }

  return finalizeResponse(request, await passThroughToHandler(request, response, scope, authContext), allowedOrigin);
}

// Configuração para aplicar o middleware apenas em rotas de API sensíveis
export const config = {
  matcher: [
    '/login',
    '/redirect',
    '/reset-password',
    '/escola/:path*',
    '/api/escola/:path*',
    '/api/escolas/:path*',
    '/admin/:path*',
    '/super-admin/:path*',
    '/secretaria/:path*',
    '/financeiro/:path*',
    '/professor/:path*',
    '/aluno/:path*',
    '/agenda/:path*',
    '/minhas-turmas/:path*',
    '/honorarios/:path*',
    '/dashboard/:path*',
    '/meus-cursos/:path*',
    '/pagamentos/:path*',
    '/loja-cursos/:path*',
    '/conquistas/:path*',
    '/formacao/:path*',
    '/api/escolas/create/:path*',
    '/api/auth/login/:path*',
    '/api/alunos/ativar-acesso/:path*',
    '/api/public/documentos/:path*',
    '/api/public/admissoes/:path*',
    '/api/financeiro/:path*',
    '/api/secretaria/:path*',
    '/api/professor/:path*',
    '/api/aluno/:path*',
    '/api/jobs/auth-admin',
    '/api/:path*',
    '/conta/:path*',
    '/crm/:path*',
    '/app/:path*',
    '/parceiros/:path*',
    '/documentos/:path*',
    '/migracao/:path*',
    '/onboarding/:path*',
    '/admin-seed/:path*',
  ],
};
