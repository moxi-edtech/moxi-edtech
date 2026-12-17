import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";

import { isSuperAdminRole } from "@/lib/auth/requireSuperAdminAccess";
import { supabaseRouteClient } from "@/lib/supabaseServer";

export async function requireSuperAdminRoute() {
  const supabase = await supabaseRouteClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false as const,
      response: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }),
    };
  }

  const { data: roles, error: profileError } = await supabase
    .from("profiles")
    .select("role")
    .eq("user_id", user.id)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(1);

  const profileRole = (roles?.[0] as { role?: string } | undefined)?.role ?? null;
  if (profileError || !isSuperAdminRole(profileRole)) {
    return {
      ok: false as const,
      response: NextResponse.json({ ok: false, error: "Somente Super Admin" }, { status: 403 }),
    };
  }

  return { ok: true as const, supabase, user: user as User, role: profileRole };
}
