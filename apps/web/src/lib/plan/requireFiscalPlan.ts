import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";

type FiscalEntitlementResult = { ok: true } | { ok: false; status: number; code: string; message: string };

/**
 * Fiscal is an add-on contracted by each school. The school plan (Premium included), a role and
 * Super Admin do not replace it. Only new issuance asks: history, corrections and pending work stay
 * available. The database enforces the same rule again (fiscal_unified_activation_v1.sql).
 */
export async function requireFiscalEntitlement(supabase: SupabaseClient<Database>, escolaId: string | null): Promise<FiscalEntitlementResult> {
  if (!escolaId) return { ok: false, status: 403, code: "NO_SCHOOL", message: "Sem escola associada para emitir documentos fiscais." };
  const rpc = supabase as unknown as { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string } | null }> };
  const { data, error } = await rpc.rpc("fiscal_school_entitlement_v1", { p_escola: escolaId });
  if (error?.code === "42501") return { ok: false, status: 403, code: "FORBIDDEN", message: "Sem acesso fiscal nesta escola." };
  // Not installed or not readable is not permission.
  if (error) return { ok: false, status: 503, code: "FISCAL_ENTITLEMENT_UNAVAILABLE", message: "O Fiscal não está disponível nesta escola." };
  return data === true ? { ok: true } : { ok: false, status: 403, code: "FISCAL_NOT_SUBSCRIBED", message: "O Fiscal não está activo nesta escola." };
}
