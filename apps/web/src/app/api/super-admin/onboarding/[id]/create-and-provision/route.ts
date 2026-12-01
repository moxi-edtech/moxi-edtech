import { NextResponse } from "next/server";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import type { DBWithRPC } from "@/types/supabase-augment";
import { CreateEscolaBodySchema, CreateSchoolError, finalizeSchoolAdminAndEmails, provisionStaffContact } from "@/lib/escolas/create-school";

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

    const { data, error } = await auth.supabase.rpc("create_and_provision_escola_from_onboarding", {
      p_request_id: id,
      p_nome: createAndProvisionBody.nome,
      p_nif: nif,
      p_endereco: createAndProvisionBody.endereco ?? null,
      p_plano: createAndProvisionBody.plano ?? null,
      p_admin_email: adminEmail,
      p_admin_telefone: adminTelefone,
      p_admin_nome: adminNome,
      p_actor_id: auth.user.id,
    } as any);

    if (error) {
      return NextResponse.json({ ok: false, error: error.message || "Falha ao criar e provisionar escola." }, { status: 400 });
    }

    const payload = data as {
      ok?: boolean;
      escola_id?: string;
      escola?: Record<string, unknown>;
      provision?: Record<string, unknown>;
    } | null;
    const escolaPayload = (payload?.escola ?? {}) as Record<string, unknown>;

    const escolaId = payload?.escola_id ?? ((escolaPayload.escolaId || escolaPayload.escola_id) as string | undefined) ?? null;
    if (!payload?.ok || !escolaId) {
      return NextResponse.json({ ok: false, error: "RPC não devolveu escola provisionada." }, { status: 500 });
    }

    const effects = await finalizeSchoolAdminAndEmails(req, auth.supabase, createAndProvisionBody, {
      payload: escolaPayload as any,
      escolaId,
      escolaNome: String((escolaPayload.escolaNome || escolaPayload.escola_nome || createAndProvisionBody.nome) ?? createAndProvisionBody.nome),
      adminEmail,
      adminTelefone,
      adminNome,
      adminPapel: createAndProvisionBody.admin?.papel ?? "admin",
    });

    const anoLetivoId = (payload?.provision as any)?.ano_letivo_id;

    let curriculumProvisioning: { ok: boolean; status: 'not_requested' | 'pending' | 'published'; message?: string } = { ok: true, status: 'not_requested' };
    const staffProvisioning: Array<Awaited<ReturnType<typeof provisionStaffContact>>> = [];

    // Apply curriculum preset automatically if defined in the onboarding request
    if (anoLetivoId) {
      curriculumProvisioning = { ok: false, status: 'pending', message: 'Instalação curricular por confirmar.' };
      try {
        const { data: reqData, error: requestError } = await (auth.supabase
          .from("onboarding_requests")
          .select("curriculum_preset, financeiro, contacto_secretaria, contacto_financeiro, contacto_pedagogico")
          .eq("id", id) as any)
          .maybeSingle();

        if (requestError) throw requestError;

        // Provision organizational contacts if present
        if (reqData) {
          const sec = (reqData as any).contacto_secretaria;
          if (sec && sec.email && sec.nome) {
            staffProvisioning.push(await provisionStaffContact(req, auth.supabase, {
              email: sec.email,
              nome: sec.nome,
              telefone: sec.telefone || null,
              escolaId,
              papel: "secretaria",
              escolaNome: String((escolaPayload.escolaNome || escolaPayload.escola_nome || createAndProvisionBody.nome) ?? createAndProvisionBody.nome),
            }));
          }
          const fin = (reqData as any).contacto_financeiro;
          if (fin && fin.email && fin.nome) {
            staffProvisioning.push(await provisionStaffContact(req, auth.supabase, {
              email: fin.email,
              nome: fin.nome,
              telefone: fin.telefone || null,
              escolaId,
              papel: "financeiro",
              escolaNome: String((escolaPayload.escolaNome || escolaPayload.escola_nome || createAndProvisionBody.nome) ?? createAndProvisionBody.nome),
            }));
          }
          const ped = (reqData as any).contacto_pedagogico;
          if (ped && ped.email && ped.nome) {
            staffProvisioning.push(await provisionStaffContact(req, auth.supabase, {
              email: ped.email,
              nome: ped.nome,
              telefone: ped.telefone || null,
              escolaId,
              papel: "admin_escola",
              escolaNome: String((escolaPayload.escolaNome || escolaPayload.escola_nome || createAndProvisionBody.nome) ?? createAndProvisionBody.nome),
            }));
          }
        }

        const { data: scoped, error: scopeError } = await (auth.supabase as any).rpc("super_admin_install_onboarding_curriculum", {
          p_request_id: id,
          p_escola_id: escolaId,
          p_ano_letivo_id: anoLetivoId,
        });
        if (scopeError || scoped?.ok !== true) {
          curriculumProvisioning = { ok: false, status: 'pending', message: scopeError?.message ?? scoped?.message ?? 'Instalação curricular não confirmada.' };
          console.error("[onboarding.create-and-provision] Falha na instalação curricular", { escolaId: escolaId, code: scopeError?.code });
        } else {
          curriculumProvisioning = { ok: true, status: ['published', 'already_published'].includes(scoped.status) ? 'published' : 'not_requested' };
        }
      } catch (err) {
        if (curriculumProvisioning.status === 'pending') curriculumProvisioning = { ok: false, status: 'pending', message: 'Instalação curricular não concluída; retome a configuração da escola.' };
        console.error("[onboarding.create-and-provision] Erro ao auto-instalar preset curricular:", err);
      }
    }

    return NextResponse.json({
      ok: true,
      escolaId,
      escola: payload?.escola ?? null,
      provision: payload?.provision ?? null,
      staffProvisioning,
      curriculumProvisioning,
      ...effects,
    });
  } catch (err) {
    if (err instanceof CreateSchoolError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }

    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
