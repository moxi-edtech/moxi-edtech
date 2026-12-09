import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import type { Database } from "~types/supabase";
import { readBillingBankDetails } from "@/lib/billing/bank-details";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const db = await supabaseServerTyped<Database>();
    const { data: { user }, error } = await db.auth.getUser();
    if (error || !user || !user.email_confirmed_at || (user.banned_until && Date.parse(user.banned_until) > Date.now())) return json({ ok: false, error: "Não autenticado." }, 401);
    const rotation = await (db as any).rpc("klasse_password_rotation_status");
    if (rotation.error || rotation.data?.required !== false || rotation.data?.session_stale !== false) return json({ ok: false, error: "Acesso indisponível." }, 403);
    const schoolId = await resolveEscolaIdForUser(db, user.id, id);
    if (!schoolId) return json({ ok: false, error: "Acesso negado." }, 403);
    // Fresh membership check even when the tenant resolver returned a cached ID.
    // Never grant access based on a role or school ID supplied in JWT metadata.
    const admin = supabaseServerRole();
    const [membership, profile] = await Promise.all([
      admin.from("escola_users").select("user_id").eq("escola_id", schoolId).eq("user_id", user.id).in("papel", ["admin", "admin_escola", "staff_admin", "admin_financeiro", "financeiro"]).limit(1).maybeSingle(),
      admin.from("profiles").select("user_id").eq("user_id", user.id).is("deleted_at", null).limit(1).maybeSingle(),
    ]);
    if (membership.error || profile.error) return json({ ok: false, error: "Não foi possível verificar o acesso." }, 503);
    if (!membership.data || !profile.data) return json({ ok: false, error: "Acesso negado." }, 403);
    const { data, error: readError } = await (admin as any).from("super_admin_commercial_settings")
      .select("banco,titular_conta,iban,numero_conta,kwik_chave").eq("id", true).maybeSingle();
    if (readError) return json({ ok: false, error: "Dados bancários indisponíveis." }, 503);
    return json({ ok: true, bank: readBillingBankDetails(data), reference: "KLASSE-" + schoolId.replace(/-/g, "").toUpperCase() });
  } catch {
    return json({ ok: false, error: "Dados bancários indisponíveis." }, 503);
  }
}
