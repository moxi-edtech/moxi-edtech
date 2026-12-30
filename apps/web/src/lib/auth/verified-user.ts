import { headers } from "next/headers";
import {
  resolveVerifiedIdentitySecret,
  resolveVerifiedUser as resolveVerifiedUserCore,
  VERIFIED_IDENTITY_HEADER,
} from "@moxi/auth-middleware";

/**
 * Canonical handler identity. Uses the signed middleware header when it
 * verifies and is bound to the presented token; otherwise falls back to
 * auth.getUser() exactly as before. Authorization (membership, RPC, RLS)
 * remains the caller's fresh responsibility.
 */
export async function resolveVerifiedUser(supabase: {
  auth: {
    getUser: () => Promise<{ data: { user: any }; error: any }>;
    getSession?: () => Promise<{ data: { session: { access_token?: string } | null }; error: any }>;
  };
}) {
  let headerValue: string | null = null;
  let authorization: string | null = null;
  try {
    const requestHeaders = await headers();
    headerValue = requestHeaders.get(VERIFIED_IDENTITY_HEADER);
    authorization = requestHeaders.get("authorization");
  } catch {
    // Outside a request scope (unit tests, jobs): no header, getUser path.
  }
  return resolveVerifiedUserCore(supabase, {
    headerValue,
    secret: resolveVerifiedIdentitySecret(),
    authorization,
  });
}
