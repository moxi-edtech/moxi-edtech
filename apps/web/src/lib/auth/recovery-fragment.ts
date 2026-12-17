// URL fragments are browser-local; never send the proof in a GET or log it.
export const RECOVERY_TOKEN_HASH_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
export function readRecoveryFragment(hash: string): { present: boolean; token: string | null } {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  if (!params.has("token_hash")) return { present: false, token: null };
  const values = params.getAll("token_hash");
  // Reject duplicate or mixed credential fragments, rather than choosing an arbitrary identity.
  if (values.length !== 1 || [...params.keys()].length !== 1 || !RECOVERY_TOKEN_HASH_PATTERN.test(values[0])) {
    return { present: true, token: null };
  }
  return { present: true, token: values[0] };
}

// Keep the no-referrer policy on the recovery page and every response from
// its submission endpoint, even when the generic middleware runs last.
export function isRecoveryResponsePath(pathname: string): boolean {
  const path = pathname.replace(/\/$/, "");
  return path === "/reset-password" || path === "/api/auth/password-rotation";
}

// PKCE code verifiers are not authenticated sessions. Cookie presence is only a hint.
export function isSupabaseSessionCookieName(name: string): boolean {
  return name.startsWith("sb-") && !name.includes("code-verifier") &&
    (name.includes("auth-token") || name.includes("access-token") || name.includes("refresh-token"));
}

// These exact public routes and framework assets never require an identity.
// Never exempt arbitrary file extensions or API paths.
export function isPublicRecoveryResource(pathname: string, method: string): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  if (pathname.includes("%") || pathname.includes("\\") || pathname.split("/").some(part => part === "." || part === "..")) return false;
  const path = pathname.replace(/\/$/, "");
  return path === "/reset-password" || path === "/forgot-password" ||
    path.startsWith("/_next/static/") || path === "/_next/image" ||
    ["/manifest.json", "/fonts/sora-variable.ttf", "/logo-klasse-ui.png", "/favicon.ico", "/favicon-32x32.png", "/favicon-16x16.png", "/apple-touch-icon.png"].includes(path);
}

// The provider must enforce the same per-recipient interval across all callers.
export const RECOVERY_RETRY_SECONDS = 300;
export function isRecoveryRateLimited(error: { status?: number; code?: string } | null | undefined): boolean {
  return Boolean(error && (error.status === 429 || error.code === "over_email_send_rate_limit" || error.code === "over_request_rate_limit"));
}
export function recoveryRetryRemaining(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

// An explicit provider error must never fall back to an unrelated browser session.
export function hasRecoveryLinkError(search: string, hash: string): boolean {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  return ["error", "error_code", "error_description"].some(key => query.has(key) || fragment.has(key));
}

/** The provider deliberately conflates missing, replaced, consumed and expired proof. */
export function classifyRecoveryProofError(error: { code?: string; status?: number; message?: string } | null | undefined) {
  if (isRecoveryRateLimited(error)) return "rate_limited";
  if (error?.code === "otp_expired") {
    // Only classify explicit, unambiguous messages; never infer from the generic code.
    const message = error.message?.trim().toLowerCase();
    if (message === "email link has expired" || message === "token has expired") return "expired";
    if (message === "token already used" || message === "token has already been used") return "already_used";
    if (message === "token has been replaced" || message === "token superseded") return "superseded";
    return "invalid_or_expired";
  }
  return "verification_failed";
}
