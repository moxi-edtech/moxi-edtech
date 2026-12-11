import "server-only";
import type { createRouteClient } from "@/lib/supabase/route-client";

// The actual actor's authenticated session, not a role or user ID in the request.
export async function hasLiveDirectorGeneralStaffSession(client: Awaited<ReturnType<typeof createRouteClient>>) {
  const { data, error } = await client.rpc("klasse_password_rotation_status");
  return !error && data?.required === false && data?.session_stale === false;
}
