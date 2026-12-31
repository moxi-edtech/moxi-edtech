"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { readPasswordRotationStatus, passwordRotationBlocked } from "@moxi/auth-middleware";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import { logAuthEvent } from "@/lib/auth-log";
import { readEnv } from "@/lib/env";
import { checkLoginRateLimit } from "@/lib/rateLimit";
import { getUserTenants } from "@/lib/getUserTenants";
import { setTenantContextCookie, clearTenantContextCookie } from "@/lib/tenantContextCookie";
import { classifyPasswordSignInError } from "@/lib/passwordSignInError";
import { canUseQaResolver, hasQaResolverContext, resolveQaIdentifier, QA_IDENTIFIER_BINDING } from "@/lib/qaIdentifierTransport";

type ResolveIdentifierJobResponse = {
  ok?: boolean;
  data?: { email?: string };
  error?: string;
};

type AccessContext = {
  ip: string;
  userAgent: string | null;
  geo: {
    city: string | null;
    region: string | null;
    country: string | null;
    latitude: string | null;
    longitude: string | null;
    timezone: string | null;
  };
};

const LoginSchema = z.object({
  identifier: z.string().trim().min(1, "Informe o email ou número de processo."),
  password: z.string().min(1, "A senha não pode estar em branco."),
  redirect_to: z.string().optional(),
});

function normalizeReturnTo(raw: string | null | undefined) {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const parsed = new URL(value);
    const allowedHosts = new Set([
      "app.klasse.ao",
      "formacao.klasse.ao",
      "app.lvh.me:3001",
      "formacao.lvh.me:3002",
    ]);
    for (const origin of [
      process.env.AUTH_ADMIN_BASE_URL,
      process.env.NEXT_PUBLIC_KLASSE_K12_URL,
      process.env.NEXT_PUBLIC_KLASSE_FORMACAO_URL,
      process.env.KLASSE_K12_LOCAL_ORIGIN,
      process.env.KLASSE_FORMACAO_LOCAL_ORIGIN,
    ]) {
      if (!origin) continue;
      try {
        allowedHosts.add(new URL(origin).host);
      } catch {
        // Ignorar origem mal configurada sem abrir o redirect.
      }
    }
    if (["http:", "https:"].includes(parsed.protocol) && allowedHosts.has(parsed.host)) {
      return parsed.toString();
    }
  } catch {
    // Destino inválido: continuar no destino padrão.
  }
  return "";
}

function firstForwardedIp(value: string | null) {
  return value?.split(",")[0]?.trim() || null;
}

function decodeHeader(value: string | null) {
  if (!value) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function getAccessContext(headerStore: Awaited<ReturnType<typeof headers>>): AccessContext {
  const ip =
    firstForwardedIp(headerStore.get("x-forwarded-for")) ??
    headerStore.get("x-real-ip") ??
    headerStore.get("cf-connecting-ip") ??
    "unknown";

  return {
    ip,
    userAgent: headerStore.get("user-agent"),
    geo: {
      city: decodeHeader(headerStore.get("x-vercel-ip-city")),
      region: decodeHeader(headerStore.get("x-vercel-ip-country-region")),
      country: headerStore.get("x-vercel-ip-country") ?? headerStore.get("cf-ipcountry"),
      latitude: headerStore.get("x-vercel-ip-latitude"),
      longitude: headerStore.get("x-vercel-ip-longitude"),
      timezone: decodeHeader(headerStore.get("x-vercel-ip-timezone")),
    },
  };
}

function resolveAuthAdminBaseUrl() {
  if (process.env.NODE_ENV === "development") {
    return readEnv(process.env.KLASSE_K12_LOCAL_ORIGIN, "http://app.lvh.me:3001");
  }
  return readEnv(process.env.AUTH_ADMIN_BASE_URL, "https://app.klasse.ao");
}

function uniqueEmails(values: Array<string | null | undefined>) {
  return Array.from(
    new Set(
      values
        .map((value) => String(value ?? "").trim().toLowerCase())
        .filter((value) => value.includes("@"))
    )
  );
}

function buildCanonicalStudentEmails(identifier: string) {
  const raw = identifier.trim();
  if (raw.includes("@")) return [];

  const upper = raw.toUpperCase();
  const compact = upper.replace(/[^A-Z0-9]/g, "");
  const loginLike = /^(?:[A-Z][A-Z0-9]{2,7}\d{5}|[A-Z]{2,8}-\d{3,}|[A-Z]{2,8}-\d{4}-\d{6})$/i;
  if (!loginLike.test(raw)) return [];

  return uniqueEmails([
    `${upper}@klasse.ao`,
    compact ? `${compact}@klasse.ao` : null,
  ]);
}

function isSupabaseAuthCookie(name: string) {
  return name.startsWith("sb-") && (name.includes("auth-token") || name.includes("access-token") || name.includes("refresh-token"));
}

async function clearExistingAuthCookies() {
  const headerStore = await headers();
  const cookieStore = await cookies();
  const cookieHeader = headerStore.get("cookie") ?? "";
  const cookieNames = Array.from(
    new Set(
      cookieHeader
        .split(";")
        .map((part) => part.trim().split("=")[0]?.trim())
        .filter(Boolean) as string[]
    )
  );

  const domain =
    readEnv(process.env.KLASSE_COOKIE_DOMAIN, process.env.KLASSE_AUTH_COOKIE_DOMAIN) ||
    (process.env.NODE_ENV === "production" ? ".klasse.ao" : ".lvh.me");

  for (const name of cookieNames) {
    if (name !== "klasse_ctx" && !isSupabaseAuthCookie(name)) continue;

    cookieStore.set(name, "", {
      path: "/",
      maxAge: 0,
      httpOnly: false,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
    });

    if (domain) {
      cookieStore.set(name, "", {
        path: "/",
        maxAge: 0,
        httpOnly: false,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        domain,
      });
    }
  }
}

async function resolvePreferredTenantIdForUser(
  supabase: Awaited<ReturnType<typeof supabaseRouteClient>>,
  userId: string,
  appMetadata?: Record<string, unknown> | null
) {
  const { data: profile } = await supabase
    .from("profiles")
    .select("current_escola_id")
    .eq("user_id", userId)
    .maybeSingle();

  return (
    String((profile as { current_escola_id?: unknown } | null)?.current_escola_id ?? "").trim() ||
    String(appMetadata?.escola_id ?? "").trim() ||
    null
  );
}

function qaResolverEnvironment() {
  return {
    authOrigin: process.env.NEXT_PUBLIC_KLASSE_AUTH_URL,
    appOrigin: process.env.NEXT_PUBLIC_KLASSE_K12_URL,
    publicSupabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    serverSupabaseUrl: process.env.SUPABASE_URL,
    authAdminOrigin: process.env.AUTH_ADMIN_BASE_URL,
    token: process.env.KLASSE_QA_AUTH_RESOLVER_TOKEN,
  };
}

async function resolveIdentifierToEmails(identifier: string): Promise<string[]> {
  if (identifier.includes("@")) return [identifier.toLowerCase()];

  const fallbackEmails = buildCanonicalStudentEmails(identifier);
  const qa = qaResolverEnvironment();
  if (hasQaResolverContext(qa)) {
    if (!canUseQaResolver(qa)) return fallbackEmails;
    try {
      // Import only in the exact QA Worker environment (Next/Node/production
      // keep the previous transport). Service binding, never a public fetch.
      const { env } = await import(/* webpackIgnore: true */ "cloudflare:workers");
      const email = await resolveQaIdentifier(identifier, qa, env[QA_IDENTIFIER_BINDING]);
      return uniqueEmails([email, ...fallbackEmails]);
    } catch {
      return fallbackEmails;
    }
  }

  const token = readEnv(process.env.AUTH_ADMIN_JOB_TOKEN, process.env.CRON_SECRET);
  if (!token) return fallbackEmails;

  const baseUrl = resolveAuthAdminBaseUrl();

  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/api/jobs/auth-admin`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-job-token": token,
      },
      body: JSON.stringify({ action: "resolveIdentifierToEmail", payload: { identifier } }),
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
    });

    const json = (await response.json().catch(() => null)) as ResolveIdentifierJobResponse | null;
    if (!response.ok || !json?.ok) return fallbackEmails;

    const email = json.data?.email;
    return uniqueEmails([email, ...fallbackEmails]);
  } catch {
    return fallbackEmails;
  }
}

async function recordUserAccess(params: {
  userId: string;
  tenantId: string | null;
  tenantType: "k12" | "formacao" | "solo_creator" | null;
  role: string | null;
  access: AccessContext;
}) {
  // The QA identifier token is intentionally not telemetry/admin authority.
  if (hasQaResolverContext(qaResolverEnvironment())) return;
  const token = readEnv(process.env.AUTH_ADMIN_JOB_TOKEN, process.env.CRON_SECRET);
  if (!token) return;

  const baseUrl = resolveAuthAdminBaseUrl();

  try {
    await fetch(`${baseUrl.replace(/\/$/, "")}/api/jobs/auth-admin`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-job-token": token,
      },
      body: JSON.stringify({
        action: "recordUserAccess",
        payload: {
          userId: params.userId,
          tenantId: params.tenantId,
          tenantType: params.tenantType,
          role: params.role,
          route: "/login",
          ip: params.access.ip,
          userAgent: params.access.userAgent,
          geo: params.access.geo,
        },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
    });
  } catch {
    // Login não deve falhar por telemetria operacional.
  }
}

export async function loginAction(_: unknown, formData: FormData) {
  const headerStore = await headers();
  const access = getAccessContext(headerStore);
  const rate = await checkLoginRateLimit(access.ip);
  if (!rate.success) {
    logAuthEvent({
      action: "deny",
      route: "/login",
      details: { reason: "rate_limited", ip: rate.ip },
    });
    return { ok: false, message: "Muitas tentativas. Tente novamente em instantes." };
  }

  const parsed = LoginSchema.safeParse({
    identifier: formData.get("identifier"),
    password: formData.get("password"),
    redirect_to: formData.get("redirect_to"),
  });

  if (!parsed.success) {
    const message = parsed.error.errors.map((err) => err.message).join(" ");
    logAuthEvent({
      action: "deny",
      route: "/login",
      details: { reason: "invalid_payload", ip: rate.ip },
    });
    return { ok: false, message };
  }

  console.info(
    JSON.stringify({
      event: "login_attempt",
      user: parsed.data.identifier.trim().toLowerCase(),
      ip: rate.ip,
      timestamp: new Date().toISOString(),
    })
  );

  try {
    const emails = await resolveIdentifierToEmails(parsed.data.identifier);
    if (emails.length === 0) {
      throw new Error("INVALID_CREDENTIALS");
    }

    const supabase = await supabaseRouteClient();
    // Avoid a network signOut on the critical login path: an overloaded
    // Auth provider can make it stall before password verification.
    await clearExistingAuthCookies();
    await clearTenantContextCookie();

    let signedInUserId: string | null = null;
    let signedInUserAppMetadata: Record<string, unknown> | null = null;
    for (const email of emails) {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password: parsed.data.password,
      });
      if (error) {
        const failure = classifyPasswordSignInError(error);
        if (failure === "invalid_credentials") continue;
        if (failure === "rate_limited") throw new Error("AUTH_RATE_LIMITED");
        if (failure === "email_unconfirmed") throw new Error("EMAIL_UNCONFIRMED");
        throw new Error("AUTH_UPSTREAM_UNAVAILABLE");
      }
      if (!data.user?.id) throw new Error("AUTH_UPSTREAM_UNAVAILABLE");
      signedInUserId = data.user.id;
      signedInUserAppMetadata = (data.user.app_metadata as Record<string, unknown> | null) ?? null;
      break;
    }

    if (!signedInUserId) {
      throw new Error("INVALID_CREDENTIALS");
    }

    logAuthEvent({
      action: "login",
      route: "/login",
      user_id: signedInUserId,
      tenant_type: null,
      details: { ip: rate.ip },
    });
    console.info(
      JSON.stringify({
        event: "login_success",
        path: "/login",
        hasSession: true,
        timestamp: new Date().toISOString(),
      })
    );

    const rotation = await readPasswordRotationStatus(supabase);
    if (!passwordRotationBlocked(rotation)) {
      const tenants = await getUserTenants(signedInUserId);
      let selectedTenant: (typeof tenants)[number] | null = null;
      if (tenants.length === 1) {
        const single = tenants[0];
        selectedTenant = single;
        await setTenantContextCookie({
          uid: signedInUserId,
          tenant_id: single.tenantId,
          tenant_slug: single.tenantSlug,
          tenant_type: single.tenantType,
          role: single.role,
        });
      } else {
        const preferredTenantId = await resolvePreferredTenantIdForUser(
          supabase,
          signedInUserId,
          signedInUserAppMetadata
        );
        selectedTenant = preferredTenantId
          ? tenants.find((tenant) => tenant.tenantId === preferredTenantId) ?? null
          : null;

        if (selectedTenant) {
          await setTenantContextCookie({
            uid: signedInUserId,
            tenant_id: selectedTenant.tenantId,
            tenant_slug: selectedTenant.tenantSlug,
            tenant_type: selectedTenant.tenantType,
            role: selectedTenant.role,
          });
        } else {
          await clearTenantContextCookie();
        }
      }

      await recordUserAccess({
        userId: signedInUserId,
        tenantId: selectedTenant?.tenantId ?? null,
        tenantType: selectedTenant?.tenantType ?? null,
        role: selectedTenant?.role ?? null,
        access,
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("Supabase env")) {
      return { ok: false, message: "Configuração de autenticação inválida no servidor." };
    }
    const reason =
      message === "INVALID_CREDENTIALS" ? "invalid_credentials"
      : message === "AUTH_RATE_LIMITED" ? "rate_limited"
      : message === "EMAIL_UNCONFIRMED" ? "email_not_confirmed"
      : "auth_unavailable";
    logAuthEvent({
      action: "deny",
      route: "/login",
      details: { reason, ip: rate.ip },
    });
    if (reason === "invalid_credentials") {
      return { ok: false, message: "Credenciais inválidas. Verifique os dados e tente novamente." };
    }
    if (reason === "rate_limited") {
      return { ok: false, message: "Muitas tentativas. Tente novamente em alguns minutos." };
    }
    if (reason === "email_not_confirmed") {
      return { ok: false, message: "E-mail não confirmado. Verifique sua caixa de entrada." };
    }
    return {
      ok: false,
      message: "Serviço de autenticação temporariamente indisponível. Tente novamente em instantes, sem alterar sua senha.",
    };
  }

  const returnTo = normalizeReturnTo(parsed.data.redirect_to);
  const qs = returnTo ? `?redirect=${encodeURIComponent(returnTo)}` : "";
  redirect(`/redirect${qs}`);
}

