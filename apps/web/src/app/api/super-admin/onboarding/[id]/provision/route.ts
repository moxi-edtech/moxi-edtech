import {applyApprovedIntakeLogo} from "@/lib/crm/school-intake-logo";
import { installOnboardingCurriculum } from "@/lib/escolas/onboarding-curriculum";
import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import { provisionStaffContact } from "@/lib/escolas/create-school";

export const dynamic = "force-dynamic";

const ProvisionSchema = z.union([
  z.object({ escola_id: z.string().uuid("ID de escola inválido") }).strict(),
  z.object({
    escola_id: z.string().uuid("ID de escola inválido"),
    commercial_only: z.literal(true),
    confirmed_nif: z.string().regex(/^[0-9]{9,10}$/),
    apply_first_payment: z.boolean(),
  }).strict(),
]);

async function requireSuperAdmin() {
  const supabase = await supabaseRouteClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return { ok: false as const, response: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }) };
  }
  // Database authorization, not user-editable metadata or unverified session.
  const { data: allowed, error: roleError } = await (supabase as any).rpc("check_super_admin_role");
  if (roleError || allowed !== true) {
    return { ok: false as const, response: NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 }) };
  }

  return { ok: true as const, supabase, user };
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireSuperAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await context.params;

    if (!id) {
      return NextResponse.json({ ok: false, error: "ID de onboarding inválido" }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const parsed = ProvisionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Dados inválidos: " + parsed.error.issues[0]?.message }, { status: 400 });
    }

    const { escola_id } = parsed.data;

    if ("commercial_only" in parsed.data) {
      const { confirmed_nif, apply_first_payment } = parsed.data;
      const recovery = await (auth.supabase as any).rpc("provisionar_escola_from_onboarding", {
        p_request_id: id, p_escola_id: escola_id, p_actor_id: auth.user.id, p_confirmed_nif: confirmed_nif,
        p_apply_first_payment: apply_first_payment,
      });
      if (recovery.error || recovery.data?.ok !== true) {
        const message = recovery.error?.message;
        const known: Record<string,string> = {
          COMMERCIAL_RECOVERY_IDENTITY_OR_STATE: "Confira o NIF, o administrador e a vinculação da escola.",
          COMMERCIAL_RECOVERY_TERMS: "Confira as condições comerciais publicadas.",
          COMMERCIAL_RECOVERY_PAYMENT_REVIEW: "Confira os pagamentos comerciais e a primeira mensalidade.",
          COMMERCIAL_RECOVERY_CONTRACT_CONFLICT: "Existe uma assinatura que precisa de revisão.",
          COMMERCIAL_RECOVERY_LEGACY_REVIEW: "Existem registos financeiros que precisam de revisão.",
        };
        return NextResponse.json({ ok: false, error: message && known[message] || "Não foi possível inicializar a assinatura." }, { status: recovery.error?.code === "42501" ? 403 : recovery.error?.code === "23514" ? 409 : 500 });
      }
      return NextResponse.json({ ok: true, commercialRecovery: recovery.data }, { headers: { "Cache-Control": "no-store" } });
    }

    const { data, error: rpcError } = await auth.supabase.rpc("provisionar_escola_from_onboarding", {
      p_request_id: id,
      p_escola_id: escola_id,
      p_actor_id: auth.user.id,
    });

    if (rpcError) {
      return NextResponse.json({ ok: false, error: "Erro no banco de dados: " + rpcError.message }, { status: 400 });
    }

    const payload = data as {
      ok?: boolean;
      ano_letivo_id?: string;
      already_provisioned?: boolean;
      billingProvisioning?: { status: string };
    } | null;

    if (payload?.ok !== true) {
      return NextResponse.json({ ok: false, error: "Provisionamento não confirmado." }, { status: 409 });
    }
    const logoProvisioning=await applyApprovedIntakeLogo(id,escola_id);
    const staffProvisioning: Array<Awaited<ReturnType<typeof provisionStaffContact>>> = [];
    const curriculumProvisioning = await installOnboardingCurriculum(auth.supabase as any, id, escola_id, payload.ano_letivo_id);

    // Old installations and already-provisioned retries return no billing status.
    // Keep their original idempotent initializer; new provisioners return the result directly.
    let billingProvisioning = payload.billingProvisioning;
    if (!billingProvisioning) {
      const billingResult = await (auth.supabase as any).rpc("saas_billing_start_from_onboarding", { p_request: id, p_school: escola_id });
      billingProvisioning = billingResult.error ? { status: "pending_review" } : billingResult.data;
      if (billingResult.error) console.error("SAAS_BILLING_ONBOARDING_PENDING", { code: billingResult.error.code });
    }
    return NextResponse.json({
      ok: true,
      billingProvisioning,
      data,
      staffProvisioning,
      curriculumProvisioning,
      logoProvisioning,
    });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err.message || "Erro interno" }, { status: 500 });
  }
}
