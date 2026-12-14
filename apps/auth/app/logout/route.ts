import { NextResponse } from "next/server";
import { appendExpireResponseCookie } from "@moxi/auth-middleware";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import { clearTenantContextCookie } from "@/lib/tenantContextCookie";
import { readEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

function resolveLoginUrl(request: Request, next: string | null) {
  const base =
    process.env.NODE_ENV === "production"
      ? readEnv(process.env.KLASSE_AUTH_URL, "https://auth.klasse.ao/login")
      : readEnv(process.env.KLASSE_AUTH_LOCAL_URL, "http://auth.lvh.me:3000/login");

  const url = new URL(base, request.url);
  if (next) url.searchParams.set("redirect", next);
  return url;
}

function isSupabaseAuthCookie(name: string) {
  return name.startsWith("sb-") && (name.includes("auth-token") || name.includes("access-token") || name.includes("refresh-token"));
}

export async function GET(request: Request) {
  const reqUrl = new URL(request.url);
  const next = reqUrl.searchParams.get("next");
  const response = NextResponse.redirect(resolveLoginUrl(request, next));
  response.headers.set("Cache-Control", "private, no-store");

  try {
    const supabase = await supabaseRouteClient();
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Best-effort cleanup.
  }

  try {
    await clearTenantContextCookie();
  } catch {
    // Best-effort cleanup.
  }

  const cookieHeader = request.headers.get("cookie") ?? "";
  const cookieNames = Array.from(
    new Set(["klasse_ctx", ...(
      cookieHeader
        .split(";")
        .map((part) => part.trim().split("=")[0]?.trim())
        .filter(Boolean) as string[])])
  );

  const domain =
    readEnv(process.env.KLASSE_COOKIE_DOMAIN, process.env.KLASSE_AUTH_COOKIE_DOMAIN) ||
    (process.env.NODE_ENV === "production" ? ".klasse.ao" : ".lvh.me");

  for (const name of cookieNames) {
    if (name === "klasse_ctx" || isSupabaseAuthCookie(name)) {
      appendExpireResponseCookie(response, name);
      if (domain) appendExpireResponseCookie(response, name, domain);
    }
  }

  return response;
}
