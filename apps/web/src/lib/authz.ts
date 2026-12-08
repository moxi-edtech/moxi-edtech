// apps/web/src/lib/authz.ts
import { SupabaseClient, type User } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { isRoleAllowedForProduct, roleMatchesAllowedRoles, type ProductContext } from "@/lib/permissions";

export type Role =
  | "secretaria"
  | "admin"
  | "super_admin"
  | "financeiro"
  | "admin_financeiro"
  | "admin_secretaria"
  | "admin_secretario"
  | "secretaria_financeiro"
  | "admin_escola"
  | "staff_admin"
  | "diretor"
  | "professor"
  | "formacao_admin"
  | "formacao_secretaria"
  | "formacao_financeiro"
  | "formador"
  | "formando";

interface RequireRoleInSchoolParams {
  supabase: SupabaseClient;
  escolaId: string;
  roles: Role[];
  productContext?: ProductContext;
}

/**
 * KLASSE AuthZ (SSOT = escola_users)
 * - NÃO depende de profiles
 * - Super admin bypass via RPC (check_super_admin_role) ou via escola_users.papel
 */
export async function requireRoleInSchool(params: RequireRoleInSchoolParams): Promise<{ user: User | null; error?: NextResponse }> {
  const guard = await createSchoolRoleGuard(params.supabase);
  return guard.requireRoleInSchool(params);
}

/** Request-local verified identity. No caller-supplied user or cross-request cache. */
export async function createSchoolRoleGuard(supabase: SupabaseClient) {
  const { data, error: authError } = await supabase.auth.getUser();
  const user = authError ? null : data?.user ?? null;
  return {
    user,
    requireRoleInSchool: (params: Omit<RequireRoleInSchoolParams, "supabase">) =>
      authorizeVerifiedSchoolRole({ ...params, supabase }, user),
  };
}

async function authorizeVerifiedSchoolRole({
  supabase,
  escolaId,
  roles,
  productContext,
}: RequireRoleInSchoolParams, user: User | null): Promise<{ user: User | null; error?: NextResponse }> {

  if (!user) {
    return {
      user: null,
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  // 1) Super Admin bypass (preferível: função no banco)
  // Se você tem check_super_admin_role(), use-a. Se não tiver, remove esse bloco.
  try {
    const { data: isSa, error: saErr } = await supabase.rpc("check_super_admin_role");
    if (!saErr && isSa === true) return { user };
  } catch {
    // ignore: mantém fluxo por escola_users
  }

  // 2) Membership + role in school (fonte da verdade)
  const { data: membership, error: mErr } = await supabase
    .from("escola_users")
    // Se sua coluna for "role" e não "papel", troque aqui:
    .select("escola_id, papel, user_id")
    .eq("escola_id", escolaId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (mErr) {
    return {
      user: null,
      error: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }

  if (!membership) {
    return {
      user: null,
      error: NextResponse.json(
        { error: "Forbidden", reason: "not_member_of_school" },
        { status: 403 }
      ),
    };
  }

  // Se você usa "papel" no DB, ele chega como string.
  // Validamos por whitelist sem confiar no client.
  const papel = membership.papel as Role | string;

  // Se quiser manter super_admin como papel em escola_users, suporta aqui também:
  if (papel === "super_admin") return { user };

  if (productContext && !isRoleAllowedForProduct(papel, productContext)) {
    return {
      user: null,
      error: NextResponse.json(
        { error: "Forbidden", reason: "product_context_mismatch", papel, productContext },
        { status: 403 }
      ),
    };
  }

  const product = productContext ?? "k12";

  if (!productContext) {
    try {
      const { data: hasRole, error: rpcError } = await supabase.rpc("user_has_role_in_school", {
        p_escola_id: escolaId,
        p_roles: roles,
      });
      if (!rpcError && hasRole === true) {
        return { user };
      }
    } catch {
      // Fall back to direct membership checks below when RPC context is unavailable.
    }
  }

  if (!roleMatchesAllowedRoles(papel, roles, product)) {
    return {
      user: null,
      error: NextResponse.json(
        { error: "Forbidden", reason: "insufficient_role", papel, requested_roles: roles },
        { status: 403 }
      ),
    };
  }

  return { user };
}
