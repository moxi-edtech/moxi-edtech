import { createClient } from "@supabase/supabase-js";

/** The sole email recovery issuer. No SSR cookies, PKCE verifier, admin key or password mutation. */
export async function requestPasswordRecovery(
  email: string,
  origin: string,
  credentials = { url: process.env.NEXT_PUBLIC_SUPABASE_URL || "", key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "" },
) {
  const url = credentials.url.trim();
  const key = credentials.key.trim();
  if (!url || !key) throw new Error("Recovery service unavailable");
  const redirectTo = new URL("/reset-password", origin).toString();
  const recovery = createClient(url, key, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return recovery.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo });
}
