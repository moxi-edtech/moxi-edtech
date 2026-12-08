import {applyApprovedIntakeLogo} from "@/lib/crm/school-intake-logo";
import { installOnboardingCurriculum } from "@/lib/escolas/onboarding-curriculum";
import { NextResponse } from "next/server";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import type { DBWithRPC } from "@/types/supabase-augment";
import { CreateEscolaBodySchema, CreateSchoolError, beginSchoolProvisioning, finalizeSchoolAdminAndEmails, provisionStaffContact } from "@/lib/escolas/create-school";

export const dynamic = "force-dynamic";

async function requireSuperAdmin() {
  const supabase = await supabaseRouteClient<DBWithRPC>();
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
    const parsed = CreateEscolaBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Dados inválidos: " + parsed.error.issues[0]?.message }, { status: 400 });
    }

    const createAndProvisionBody = parsed.data;
    const nif = createAndProvisionBody.nif ? createAndProvisionBody.nif.replace(/\D/g, "") : null;
    const adminEmail = createAndProvisionBody.admin?.email ? createAndProvisionBody.admin.email.trim().toLowerCase() : null;
    const adminTelefone = createAndProvisionBody.admin?.telefone ? createAndProvisionBody.admin.telefone.replace(/\D/g, "") : null;
    const adminNome = createAndProvisionBody.admin?.nome ? createAndProvisionBody.admin.nome.trim() : null;

    const payload = await beginSchoolProvisioning(auth.supabase, createAndProvisionBody, id, id);
    const escolaPayload = (payload?.escola ?? {}) as Record<string, unknown>;

    const escolaId = payload?.escola_id ?? ((escolaPayload.escolaId || escolaPayload.escola_id) as string | undefined) ?? null;
    if (!payload?.ok || !escolaId) {
      return NextResponse.json({ ok: false, error: "RPC não devolveu escola provisionada." }, { status: 500 });
    }

    const effects = await finalizeSchoolAdminAndEmails(req, auth.supabase, createAndProvisionBody, {
      payload: { ...escolaPayload, plano: payload.plano },
      operationId: id,
      escolaId,
      escolaNome: String((escolaPayload.escolaNome || escolaPayload.escola_nome || createAndProvisionBody.nome) ?? createAndProvisionBody.nome),
      adminEmail,
      adminTelefone,
      adminNome,
      adminPapel: createAndProvisionBody.admin?.papel ?? "admin",
    });

    const anoLetivoId = (payload?.provision as any)?.ano_letivo_id;

    const logoProvisioning=await applyApprovedIntakeLogo(id,escolaId);
    const staffProvisioning: Array<Awaited<ReturnType<typeof provisionStaffContact>>> = [];
    const curriculumProvisioning = await installOnboardingCurriculum(auth.supabase as any, id, escolaId, anoLetivoId);

    // Old installations and already-provisioned retries return no billing status.
    // Keep their original idempotent initializer; new provisioners return the result directly.
    let billingProvisioning = (payload.provision as { billingProvisioning?: { status: string } } | undefined)?.billingProvisioning;
    if (!billingProvisioning) {
      const billingResult = await (auth.supabase as any).rpc("saas_billing_start_from_onboarding", { p_request: id, p_school: escolaId });
      billingProvisioning = billingResult.error ? { status: "pending_review" } : billingResult.data;
      if (billingResult.error) console.error("SAAS_BILLING_ONBOARDING_PENDING", { code: billingResult.error.code });
    }
    return NextResponse.json({
      ok: true,
      billingProvisioning,
      escolaId,
      operationId: id,
      escola: payload?.escola ?? null,
      provision: payload?.provision ?? null,
      staffProvisioning,
      curriculumProvisioning,
      logoProvisioning,
      ...effects,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (err instanceof CreateSchoolError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }

    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
