import { NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import { requireFinancialSuspension } from "@/lib/school-profile/guards";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const payloadSchema = z.object({
  dia_vencimento_padrao: z.number().int().min(1).max(31),
  multa_atraso_percent: z.number().min(0).max(100),
  juros_diarios_percent: z.number().min(0).max(100),
  bloquear_inadimplentes: z.boolean().optional(),
  aceita_pagamento_parcial: z.boolean().optional(),
  moeda: z.string().min(1).optional(),
  desconto_familiar_2_filhos: z.number().min(0).max(100).optional(),
  desconto_familiar_3_filhos: z.number().min(0).max(100).optional(),
});

const resolveAnoLetivoAtivo = async (supabase: Awaited<ReturnType<typeof createRouteClient>>, resolvedEscolaId: string) => {
  const { data: anoLetivo } = await supabase
    .from("anos_letivos")
    .select("id, ano")
    .eq("escola_id", resolvedEscolaId)
    .eq("ativo", true)
    .maybeSingle();
  return anoLetivo ?? null;
};

const fetchConfiguracoesFinanceiro = async (
  supabase: Awaited<ReturnType<typeof createRouteClient>>,
  resolvedEscolaId: string
) => {
  return (supabase as any)
    .from("configuracoes_financeiro")
    .select("dia_vencimento_padrao, multa_atraso_percent, juros_diarios_percent, bloquear_inadimplentes, aceita_pagamento_parcial, moeda")
    .eq("escola_id", resolvedEscolaId)
    .maybeSingle();
};

const withNoStore = (response: NextResponse, start?: number) => {
  response.headers.set("Cache-Control", "no-store");
  if (start !== undefined) {
    response.headers.set("Server-Timing", `app;dur=${Date.now() - start}`);
  }
  return response;
};

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const start = Date.now();
  try {
    const { id: requestedEscolaId } = await params;
    const supabase = await createRouteClient();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;
    if (!user) {
      return withNoStore(NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }), start);
    }

    const resolvedEscolaId = await resolveEscolaIdForUser(supabase, user.id, requestedEscolaId);
    if (!resolvedEscolaId) {
      return withNoStore(NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 }), start);
    }

    const { data: hasRole, error: rolesError } = await supabase
      .rpc("user_has_role_in_school", {
        p_escola_id: resolvedEscolaId,
        p_roles: ["admin_escola", "secretaria", "admin", "staff_admin", "financeiro", "admin_financeiro"],
      });

    if (rolesError) {
      return withNoStore(
        NextResponse.json({ ok: false, error: "Erro ao verificar permissões." }, { status: 500 }),
        start
      );
    }
    if (!hasRole) {
      return withNoStore(NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 }), start);
    }

    const anoLetivo = await resolveAnoLetivoAtivo(supabase, resolvedEscolaId);
    if (!anoLetivo) {
      return withNoStore(
        NextResponse.json({ ok: false, error: "Ano letivo não encontrado." }, { status: 400 }),
        start
      );
    }

    const duePolicy=await (supabase as any).rpc("get_school_tuition_due_policy",{p_school:resolvedEscolaId,p_session:anoLetivo.id,p_year:anoLetivo.ano});
    if(duePolicy.error||duePolicy.data?.ok!==true)return withNoStore(NextResponse.json({ok:false,error:"Não foi possível consultar o vencimento."},{status:503}),start);
    const { data: configuracoes, error: configError } = await fetchConfiguracoesFinanceiro(supabase, resolvedEscolaId);
    if (configError) {
      return withNoStore(NextResponse.json({ ok: false, error: configError.message }, { status: 500 }), start);
    }

    let tabelaPadraoQuery = supabase
      .from("financeiro_tabelas")
      .select("dia_vencimento, multa_atraso_percentual, multa_diaria")
      .eq("escola_id", resolvedEscolaId)
      .eq("ano_letivo", anoLetivo.ano)
      .is("curso_id", null)
      .is("classe_id", null)

    tabelaPadraoQuery = applyKf2ListInvariants(tabelaPadraoQuery, {
      defaultLimit: 1,
      order: [{ column: 'updated_at', ascending: false }],
    })

    const { data, error: tabelaError } = await tabelaPadraoQuery.maybeSingle();
    if (tabelaError) return withNoStore(NextResponse.json({ ok: false, error: tabelaError.message }, { status: 500 }), start);
    const { data: politicas, error: politicasError } = await (supabase as any)
      .from("financeiro_politicas_desconto_familiar")
      .select("minimo_filhos, percentagem")
      .eq("escola_id", resolvedEscolaId)
      .eq("ano_letivo_id", anoLetivo.id)
      .eq("ativo", true);
    if (politicasError) return withNoStore(NextResponse.json({ ok: false, error: politicasError.message }, { status: 500 }), start);
    const politicaPorFilhos = new Map((politicas ?? []).map((item: any) => [Number(item.minimo_filhos), Number(item.percentagem)]));

    return withNoStore(NextResponse.json({
      ok: true,
      data: {
        dia_vencimento_padrao: duePolicy.data.common_day ?? configuracoes?.dia_vencimento_padrao ?? data?.dia_vencimento ?? 10,
        multa_atraso_percent: Number(configuracoes?.multa_atraso_percent ?? data?.multa_atraso_percentual ?? 0),
        juros_diarios_percent: Number(configuracoes?.juros_diarios_percent ?? data?.multa_diaria ?? 0),
        bloquear_inadimplentes: configuracoes?.bloquear_inadimplentes ?? false,
        aceita_pagamento_parcial: configuracoes?.aceita_pagamento_parcial ?? false,
        moeda: configuracoes?.moeda ?? "AOA",
        desconto_familiar_2_filhos: politicaPorFilhos.get(2) ?? 0,
        desconto_familiar_3_filhos: politicaPorFilhos.get(3) ?? 0,
      },
    }), start);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro inesperado";
    return withNoStore(NextResponse.json({ ok: false, error: msg }, { status: 500 }), start);
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const start = Date.now();
  try {
    const { id: requestedEscolaId } = await params;
    const supabase = await createRouteClient();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;
    if (!user) {
      return withNoStore(NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }), start);
    }

    const resolvedEscolaId = await resolveEscolaIdForUser(supabase, user.id, requestedEscolaId);
    if (!resolvedEscolaId) {
      return withNoStore(NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 }), start);
    }

    const { data: hasRole, error: rolesError } = await supabase
      .rpc("user_has_role_in_school", {
        p_escola_id: resolvedEscolaId,
        p_roles: ["admin_escola", "secretaria", "admin", "staff_admin", "financeiro", "admin_financeiro"],
      });

    if (rolesError) {
      return withNoStore(
        NextResponse.json({ ok: false, error: "Erro ao verificar permissões." }, { status: 500 }),
        start
      );
    }
    if (!hasRole) {
      return withNoStore(NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 }), start);
    }

    const body = await req.json().catch(() => ({}));
    const parsed = payloadSchema.safeParse(body);
    if (!parsed.success) {
      return withNoStore(
        NextResponse.json({ ok: false, error: "Dados inválidos.", issues: parsed.error.issues }, { status: 400 }),
        start
      );
    }

    if (parsed.data.bloquear_inadimplentes === true) {
      const operatingProfile = await resolveSchoolOperatingProfile(supabase as any, resolvedEscolaId);
      const suspensionGuard = requireFinancialSuspension(operatingProfile);
      if (!suspensionGuard.ok) return withNoStore(NextResponse.json(suspensionGuard, { status: 409 }), start);
    }

    const anoLetivo = await resolveAnoLetivoAtivo(supabase, resolvedEscolaId);
    if (!anoLetivo) {
      return withNoStore(
        NextResponse.json({ ok: false, error: "Ano letivo não encontrado." }, { status: 400 }),
        start
      );
    }

    const duePolicy=await (supabase as any).rpc("get_school_tuition_due_policy",{p_school:resolvedEscolaId,p_session:anoLetivo.id,p_year:anoLetivo.ano});
    if(duePolicy.error||duePolicy.data?.ok!==true)return withNoStore(NextResponse.json({ok:false,error:"Não foi possível consultar o vencimento."},{status:503}),start);
    // Vencimento é editado exclusivamente no preçário, nunca nesta gravação.
    // A policy is not a price. Never create a zero-priced general rule or overwrite
    // existing matriculation/tuition values when adjusting collection conditions.
    const { data, error } = await supabase
      .from("financeiro_tabelas")
      .update({
        multa_atraso_percentual: parsed.data.multa_atraso_percent,
        multa_diaria: parsed.data.juros_diarios_percent,
        updated_at: new Date().toISOString(),
      })
      .eq("escola_id", resolvedEscolaId)
      .eq("ano_letivo", anoLetivo.ano)
      .is("curso_id", null)
      .is("classe_id", null)
      .select("dia_vencimento, multa_atraso_percentual, multa_diaria");
    if (error) {
      return withNoStore(NextResponse.json({ ok: false, error: error.message }, { status: 500 }), start);
    }
    const general = data?.[0];

    const configPayload = {
      escola_id: resolvedEscolaId,
      dia_vencimento_padrao: duePolicy.data.common_day ?? parsed.data.dia_vencimento_padrao,
      multa_atraso_percent: parsed.data.multa_atraso_percent,
      juros_diarios_percent: parsed.data.juros_diarios_percent,
      bloquear_inadimplentes: parsed.data.bloquear_inadimplentes ?? false,
      moeda: parsed.data.moeda ?? "AOA",
      // Quem não envia a opção não a altera.
      ...(parsed.data.aceita_pagamento_parcial === undefined ? {} : { aceita_pagamento_parcial: parsed.data.aceita_pagamento_parcial }),
    };

    const { data: previousPolicies, error: previousError } = await (supabase as any).from("financeiro_politicas_desconto_familiar").select("minimo_filhos,percentagem,ativo").eq("escola_id", resolvedEscolaId).eq("ano_letivo_id", anoLetivo.id);
    if (previousError) return withNoStore(NextResponse.json({ ok: false, error: previousError.message }, { status: 500 }), start);
    for (const policy of [
      { minimo_filhos: 2, percentagem: parsed.data.desconto_familiar_2_filhos ?? 0 },
      { minimo_filhos: 3, percentagem: parsed.data.desconto_familiar_3_filhos ?? 0 },
    ]) {
      const previous = (previousPolicies ?? []).find((p: any) => Number(p.minimo_filhos) === policy.minimo_filhos);
      if (Number(previous?.ativo ? previous.percentagem : 0) === policy.percentagem) continue;
      const { error: policyError } = await (supabase as any)
        .from("financeiro_politicas_desconto_familiar")
        .upsert({
          escola_id: resolvedEscolaId,
          ano_letivo_id: anoLetivo.id,
          minimo_filhos: policy.minimo_filhos,
          percentagem: policy.percentagem,
          ativo: policy.percentagem > 0,
          updated_at: new Date().toISOString(),
        }, { onConflict: "escola_id,ano_letivo_id,minimo_filhos" });
      if (policyError) {
        return withNoStore(NextResponse.json({ ok: false, error: policyError.message }, { status: 500 }), start);
      }
    }

    const { data: configuracoes, error: configError } = await (supabase as any)
      .from("configuracoes_financeiro")
      .upsert(configPayload, { onConflict: "escola_id" })
      .select("dia_vencimento_padrao, multa_atraso_percent, juros_diarios_percent, bloquear_inadimplentes, aceita_pagamento_parcial, moeda")
      .single();

    if (configError?.code === "42501") {
      return withNoStore(NextResponse.json({ ok: false, error: "Só o financeiro ou a direcção pode mudar a opção de receber em partes." }, { status: 403 }), start);
    }
    if (configError) {
      return withNoStore(NextResponse.json({ ok: false, error: configError.message }, { status: 500 }), start);
    }

    const { error: familyApplyError } = await (supabase as any).rpc("aplicar_desconto_familiar", {
      p_escola_id: resolvedEscolaId,
      p_ano_letivo_id: anoLetivo.id,
    });
    if (familyApplyError) {
      return withNoStore(NextResponse.json({ ok: false, error: familyApplyError.message }, { status: 500 }), start);
    }

    return withNoStore(NextResponse.json({
      ok: true,
      data: {
        dia_vencimento_padrao: configuracoes?.dia_vencimento_padrao ?? general?.dia_vencimento ?? parsed.data.dia_vencimento_padrao,
        multa_atraso_percent: Number(
          configuracoes?.multa_atraso_percent ?? general?.multa_atraso_percentual ?? parsed.data.multa_atraso_percent
        ),
        juros_diarios_percent: Number(
          configuracoes?.juros_diarios_percent ?? general?.multa_diaria ?? parsed.data.juros_diarios_percent
        ),
        bloquear_inadimplentes: configuracoes?.bloquear_inadimplentes ?? parsed.data.bloquear_inadimplentes ?? false,
        aceita_pagamento_parcial: configuracoes?.aceita_pagamento_parcial ?? false,
        moeda: configuracoes?.moeda ?? parsed.data.moeda ?? "AOA",
        desconto_familiar_2_filhos: parsed.data.desconto_familiar_2_filhos ?? 0,
        desconto_familiar_3_filhos: parsed.data.desconto_familiar_3_filhos ?? 0,
      },
    }), start);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro inesperado";
    return withNoStore(NextResponse.json({ ok: false, error: msg }, { status: 500 }), start);
  }
}
