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
