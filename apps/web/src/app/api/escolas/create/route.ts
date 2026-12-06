import { NextResponse } from "next/server";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import type { DBWithRPC } from "@/types/supabase-augment";
import { CreateEscolaBodySchema, CreateSchoolError, createSchoolCore, finalizeSchoolAdminAndEmails } from "@/lib/escolas/create-school";
import { isSuperAdminRole } from "@/lib/auth/requireSuperAdminAccess";
import { callAuthAdminJob } from "@/lib/auth-admin-job";

export async function POST(request: Request) {
  try {
    const supabase = await supabaseRouteClient<DBWithRPC>();

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return NextResponse.json({ ok: false, error: "Não autenticado." }, { status: 401 });
      const { data: profile, error: profileError } = await supabase
        .from("profiles").select("role").eq("user_id", user.id).is("deleted_at", null).maybeSingle();
      const { data: allowed, error: roleError } = await (supabase as any).rpc("check_super_admin_role");
      if (profileError || roleError || allowed !== true || !isSuperAdminRole(profile?.role)) {
        return NextResponse.json({ ok: false, error: "Somente Super Admin pode criar escolas." }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ ok: false, error: "Não autenticado." }, { status: 401 });
    }

    const json = await request.json();
    const parsed = CreateEscolaBodySchema.safeParse(json);
    if (!parsed.success) {
      const msg = parsed.error.issues?.[0]?.message || "Dados inválidos";
      return NextResponse.json({ ok: false, error: msg }, { status: 400 });
    }

    const body = parsed.data;
    if (body.onboarding_id) return NextResponse.json({ ok: false, error: "Conclua o provisionamento a partir do pedido de onboarding." }, { status: 409 });
    if (!body.nif || !/^\d{9}$/.test(body.nif) || !body.admin?.email || !body.admin.nome?.trim() || !["admin", "admin_escola", "staff_admin", "admin_financeiro"].includes(body.admin.papel ?? "admin")) {
      return NextResponse.json({ ok: false, error: "Informe o NIF e um administrador principal válido." }, { status: 400 });
    }
    const existing = await callAuthAdminJob(request, "findUserByEmail", { email: body.admin.email.trim().toLowerCase() });
    if ((existing as { user?: { id?: string } } | null)?.user?.id) {
      return NextResponse.json({ ok: false, error: "Este email já pertence a uma conta. Verifique o utilizador antes de criar a escola." }, { status: 409 });
    }
    const core = await createSchoolCore(supabase, body);
    const effects = await finalizeSchoolAdminAndEmails(request, supabase, parsed.data, core);

    return NextResponse.json({
      ...core.payload,
      ...effects,
      ok: effects.adminProvisioned,
      error: effects.adminError ?? undefined,
    }, { status: effects.adminProvisioned ? 200 : 409, headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof CreateSchoolError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }

    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
