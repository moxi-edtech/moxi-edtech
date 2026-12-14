import { NextResponse, type NextRequest } from "next/server";
import { readPasswordRotationStatus, passwordRotationBlocked, createMiddlewareSupabaseClient, isTransientAuthError } from "@moxi/auth-middleware";
import type { Database } from "~types/supabase";
import { readEnv } from "@/lib/env";

const LOGIN_PATH = "/login";
const PUBLIC_ASSET_PATTERN = /\.(?:png|jpg|jpeg|gif|webp|svg|ico|css|js|map|txt|xml|json|woff2?)$/i;

function resolveAllowedOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return null;

  // Permite subdomínios klasse.ao e ambientes locais de desenvolvimento
  if (
    origin.endsWith(".klasse.ao") ||
    origin.startsWith("http://app.lvh.me:") ||
    origin.startsWith("http://formacao.lvh.me:") ||
    origin.startsWith("http://auth.lvh.me:") ||
    origin.startsWith("http://localhost:")
  ) {
    return origin;
  }
  return null;
}

function applyCorsHeaders(response: NextResponse, allowedOrigin: string | null) {
  if (!allowedOrigin) return;
  response.headers.set("Access-Control-Allow-Origin", allowedOrigin);
  response.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  response.headers.set(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, x-middleware-prefetch, x-nextjs-data, x-middleware-next"
  );
  response.headers.set("Access-Control-Allow-Credentials", "true");
  response.headers.set("Vary", "Origin");
}

function applyResponseCookies(source: NextResponse, target: NextResponse) {
  source.cookies.getAll().forEach(({ name, value, ...options }) => {
    target.cookies.set(name, value, options);
  });
}

function buildSupabaseClient(request: NextRequest, response: NextResponse) {
  return createMiddlewareSupabaseClient({
    request,
    response,
    supabaseUrl: process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL,
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    cookieDomain: process.env.KLASSE_COOKIE_DOMAIN || process.env.KLASSE_AUTH_COOKIE_DOMAIN,
    cookieSameSite: process.env.KLASSE_AUTH_COOKIE_SAMESITE || "lax",
    nodeEnv: process.env.NODE_ENV,
  });
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const errorParam = request.nextUrl.searchParams.get("error");
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "")
    .split(",")[0]
    .trim()
    .toLowerCase();

  const allowedOrigin = resolveAllowedOrigin(request);

  // Responde imediatamente a pedidos de preflight (OPTIONS)
  if (request.method === "OPTIONS" && allowedOrigin) {
    const response = new NextResponse(null, { status: 204 });
    applyCorsHeaders(response, allowedOrigin);
    return response;
  }

  const response = NextResponse.next();
  applyCorsHeaders(response, allowedOrigin);

  // Recovery is a public, credential-free redirect; never refresh or gate it.
  if (request.method === "GET" && pathname === "/reset-password") return response;

  // Logout must be reachable after the app origin already cleared the session.
  if (request.method === "GET" && pathname === "/logout") return response;

  // Static assets must never refresh a browser session.
  if (request.method === "GET" && (pathname.startsWith("/_next/static/") || pathname === "/_next/image" || ["/favicon.ico", "/sw.js", "/manifest.json", "/offline.html"].includes(pathname) || (pathname.startsWith("/icons/") && PUBLIC_ASSET_PATTERN.test(pathname)))) return response;

  let hasSession = false;
  try {
    const supabase = buildSupabaseClient(request, response);
    if (supabase) {
      const { data, error } = await supabase.auth.getUser();
      if (error && isTransientAuthError(error)) {
        const unavailable = NextResponse.json({ error: "AUTHORIZATION_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "private, no-store", "Retry-After": "30" } });
        applyResponseCookies(response, unavailable);
        applyCorsHeaders(unavailable, allowedOrigin);
        return unavailable;
      }
      hasSession = Boolean(data.user);
      if (data.user && pathname !== "/redirect" && pathname !== "/logout" &&
          pathname !== "/login" && !pathname.startsWith("/_next/") && !PUBLIC_ASSET_PATTERN.test(pathname)) {
        const rotation = await readPasswordRotationStatus(supabase);
        if (passwordRotationBlocked(rotation)) {
          const target = pathname.startsWith("/api/")
            ? NextResponse.json({ error: "PASSWORD_ROTATION_REQUIRED" }, { status: 403 })
            : NextResponse.redirect(new URL("/redirect", request.url), 303);
          applyResponseCookies(response, target);
          applyCorsHeaders(target, allowedOrigin);
          target.headers.set("Cache-Control", "private, no-store");
          return target;
        }
      }
    }
  } catch (error) {
    if (error instanceof Error && error.message === "PASSWORD_ROTATION_STATUS_UNAVAILABLE") {
      const unavailable = NextResponse.json({ error: "AUTHORIZATION_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "private, no-store", "Retry-After": "30" } });
      applyResponseCookies(response, unavailable);
      applyCorsHeaders(unavailable, allowedOrigin);
      return unavailable;
    }
    console.error(
      JSON.stringify({
        event: "auth_middleware_error",
        path: pathname,
        hasSession: false,
        message: error instanceof Error ? error.message : String(error),
        timestamp: new Date().toISOString(),
      })
    );
  }

  const isPublicAsset = PUBLIC_ASSET_PATTERN.test(pathname) || pathname.startsWith("/_next/");
  const publicWhenNoSession =
    pathname === LOGIN_PATH ||
    pathname.startsWith("/api/auth/") ||
    pathname.startsWith("/api/jobs/auth-admin") ||
    isPublicAsset;

  if (!hasSession && !publicWhenNoSession) {
    console.info(
      JSON.stringify({
        event: "access_denied",
        path: pathname,
        hasSession,
        timestamp: new Date().toISOString(),
      })
    );
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = LOGIN_PATH;
    loginUrl.search = "";
    loginUrl.searchParams.set("redirect", request.nextUrl.href);
    const redirectResponse = NextResponse.redirect(loginUrl);
    applyResponseCookies(response, redirectResponse);
    applyCorsHeaders(redirectResponse, allowedOrigin);
    return redirectResponse;
  }

  const allowLoginWithSession =
    pathname === LOGIN_PATH &&
    (errorParam === "no_tenant" || errorParam === "invalid_tenant" || errorParam === "context");

  if (hasSession && pathname === LOGIN_PATH && !allowLoginWithSession) {
    console.info(
      JSON.stringify({
        event: "redirect_decision",
        path: pathname,
        hasSession,
        timestamp: new Date().toISOString(),
      })
    );
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/redirect";
    redirectUrl.search = "";
    const redirectResponse = NextResponse.redirect(redirectUrl);
    applyResponseCookies(response, redirectResponse);
    applyCorsHeaders(redirectResponse, allowedOrigin);
    return redirectResponse;
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
