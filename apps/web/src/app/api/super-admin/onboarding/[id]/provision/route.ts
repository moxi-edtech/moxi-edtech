import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import { provisionStaffContact } from "@/lib/escolas/create-school";

export const dynamic = "force-dynamic";

const ProvisionSchema = z.object({
  escola_id: z.string().uuid("ID de escola inválido"),
});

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
    } | null;

    if (payload?.ok !== true) {
      return NextResponse.json({ ok: false, error: "Provisionamento não confirmado." }, { status: 409 });
    }
    let curriculumProvisioning: { ok: boolean; status: 'not_requested' | 'pending' | 'published'; message?: string } = { ok: true, status: 'not_requested' };
    const staffProvisioning: Array<Awaited<ReturnType<typeof provisionStaffContact>>> = [];

    // Apply curriculum preset automatically if defined in the onboarding request
    if (payload?.ok && payload.ano_letivo_id) {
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
              escolaId: escola_id,
              papel: "secretaria",
              escolaNome: null,
            }));
          }
          const fin = (reqData as any).contacto_financeiro;
          if (fin && fin.email && fin.nome) {
            staffProvisioning.push(await provisionStaffContact(req, auth.supabase, {
              email: fin.email,
              nome: fin.nome,
              telefone: fin.telefone || null,
              escolaId: escola_id,
              papel: "financeiro",
              escolaNome: null,
            }));
          }
          const ped = (reqData as any).contacto_pedagogico;
          if (ped && ped.email && ped.nome) {
            staffProvisioning.push(await provisionStaffContact(req, auth.supabase, {
              email: ped.email,
              nome: ped.nome,
              telefone: ped.telefone || null,
              escolaId: escola_id,
              papel: "admin_escola",
              escolaNome: null,
            }));
          }
        }

        const { data: scoped, error: scopeError } = await (auth.supabase as any).rpc("super_admin_install_onboarding_curriculum", {
          p_request_id: id,
          p_escola_id: escola_id,
          p_ano_letivo_id: payload.ano_letivo_id,
        });
        if (scopeError || scoped?.ok !== true) {
          curriculumProvisioning = { ok: false, status: 'pending', message: scopeError?.message ?? scoped?.message ?? 'Instalação curricular não confirmada.' };
          console.error("[onboarding.provision] Falha na instalação curricular", { escolaId: escola_id, code: scopeError?.code });
        } else {
          curriculumProvisioning = { ok: true, status: ['published', 'already_published'].includes(scoped.status) ? 'published' : 'not_requested' };
        }
      } catch (err) {
        if (curriculumProvisioning.status === 'pending') curriculumProvisioning = { ok: false, status: 'pending', message: 'Instalação curricular não concluída; retome a configuração da escola.' };
        console.error("[onboarding.provision] Erro ao auto-instalar preset curricular:", err);
      }
    }

    return NextResponse.json({
      ok: true,
      data,
      staffProvisioning,
      curriculumProvisioning,
    });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err.message || "Erro interno" }, { status: 500 });
  }
}
