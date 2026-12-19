// @kf2 allow-scan
import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { normalizePlanFeatureFlags } from "@/config/plans";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import type { Database } from "~types/supabase";
import { lerTerritorioEscola } from "@/lib/documentos/escolaTerritorio.server";
import { validarTerritorioEscola } from "@/lib/documentos/escolaTerritorio";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type DadosPagamento = {
  banco: string;
  titular_conta: string;
  iban: string;
  numero_conta: string;
  kwik_chave: string;
};

function cleanText(value: FormDataEntryValue | null, maxLength: number) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

function normalizeDadosPagamento(input: unknown): DadosPagamento {
  const raw = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  return {
    banco: typeof raw.banco === "string" ? raw.banco.trim().slice(0, 160) : "",
    titular_conta: typeof raw.titular_conta === "string" ? raw.titular_conta.trim().slice(0, 180) : "",
    iban: typeof raw.iban === "string" ? raw.iban.trim().slice(0, 90).toUpperCase() : "",
    numero_conta: typeof raw.numero_conta === "string" ? raw.numero_conta.trim().slice(0, 90) : "",
    kwik_chave: typeof raw.kwik_chave === "string" ? raw.kwik_chave.trim().slice(0, 120) : "",
  };
}

const withNoStore = (response: NextResponse, start?: number) => {
  response.headers.set("Cache-Control", "no-store");
  if (start !== undefined) {
    response.headers.set("Server-Timing", `app;dur=${Date.now() - start}`);
  }
  return response;
};

async function authorize(
  requestedEscolaId: string,
  supabase: Awaited<ReturnType<typeof supabaseServerTyped<Database>>>
) {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Não autenticado", status: 401, user: null, escolaId: null } as const;
  }

  const userEscolaId = await resolveEscolaIdForUser(supabase, user.id, requestedEscolaId);
  if (!userEscolaId) {
    return { error: "Acesso negado a esta escola.", status: 403, user, escolaId: null } as const;
  }

  const { data: hasRole, error: rolesError } = await supabase.rpc("user_has_role_in_school", {
    p_escola_id: userEscolaId,
    p_roles: ["admin_escola", "admin", "staff_admin", "admin_financeiro"],
  });

  if (rolesError) {
    return { error: "Erro ao verificar permissões.", status: 500, user, escolaId: null } as const;
  }

  if (!hasRole) {
    return { error: "Você não tem permissão para executar esta ação.", status: 403, user, escolaId: null } as const;
  }

  return { error: null, status: 200, user, escolaId: userEscolaId } as const;
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const start = Date.now();
  try {
    const { id: requestedEscolaId } = await params;
    const supabase = await supabaseServerTyped<Database>();
    const auth = await authorize(requestedEscolaId, supabase);
    if (auth.error || !auth.escolaId) {
      return withNoStore(NextResponse.json({ ok: false, error: auth.error }, { status: auth.status }), start);
    }
    const effectiveEscolaId = auth.escolaId;

    const { data, error } = await supabase
      .from("escolas")
      .select("id, nome, nif, endereco, logo_url, cor_primaria, plano_atual, created_at, status, aluno_portal_enabled, dados_pagamento")
      .eq("id", effectiveEscolaId)
      .maybeSingle();

    if (error) {
      console.error("Error fetching escola identidade:", error);
      return withNoStore(
        NextResponse.json({ ok: false, error: "Erro ao carregar identidade." }, { status: 500 }),
        start
      );
    }

    const plano = (data as any)?.plano_atual ?? null;
    const { data: limites } = plano
      ? await supabase
          .from("app_plan_limits")
          .select("plan, price_mensal_kz, max_alunos, max_admin_users, max_storage_gb, professores_ilimitados, api_enabled, multi_campus, fin_recibo_pdf, sec_upload_docs, sec_matricula_online, doc_qr_code, app_whatsapp_auto, suporte_prioritario")
          .eq("plan", plano)
          .maybeSingle()
      : { data: null };

    const limitesNormalizados = normalizePlanFeatureFlags(limites);

    const { data: assinatura } = await supabase
      .from("assinaturas")
      .select("valor_kz, ciclo, status")
      .eq("escola_id", effectiveEscolaId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const territorio = await lerTerritorioEscola(supabase, effectiveEscolaId);
    return withNoStore(
      NextResponse.json({
        ok: true,
        data: {
          ...data,
          provincia_codigo: territorio.provinciaCodigo,
          municipio_codigo: territorio.municipioCodigo,
          provincia: territorio.provincia,
          municipio: territorio.municipio,
          territorio_disponivel: territorio.disponivel,
          dados_pagamento: normalizeDadosPagamento((data as { dados_pagamento?: unknown } | null)?.dados_pagamento),
        },
        limites: limitesNormalizados,
        assinatura: assinatura ?? null,
      }),
      start
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("Error in identidade GET API:", message);
    return withNoStore(NextResponse.json({ ok: false, error: message }, { status: 500 }), start);
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const start = Date.now();
  try {
    const { id: requestedEscolaId } = await params;
    const supabase = await supabaseServerTyped<Database>();
    const auth = await authorize(requestedEscolaId, supabase);
    if (auth.error || !auth.escolaId) {
      return withNoStore(NextResponse.json({ ok: false, error: auth.error }, { status: auth.status }), start);
    }

    const escolaId = auth.escolaId;
    const form = await request.formData();
    const file = form.get("logo");
    const removeLogo = String(form.get("removeLogo") ?? "false") === "true";
    const corPrimariaRaw = form.get("cor_primaria");
    const corPrimaria =
      typeof corPrimariaRaw === "string" && corPrimariaRaw.trim() ? corPrimariaRaw.trim() : null;
    const banco = cleanText(form.get("banco"), 160);
    const titularConta = cleanText(form.get("titular_conta"), 180);
    const iban = cleanText(form.get("iban"), 90).toUpperCase();
    const numeroConta = cleanText(form.get("numero_conta"), 90);
    const kwikChave = cleanText(form.get("kwik_chave"), 120);
    const hasDadosPagamentoFields =
      form.has("banco") || form.has("titular_conta") || form.has("iban") || form.has("numero_conta") || form.has("kwik_chave");

    const hasTerritorioFields = form.has("provincia_codigo") || form.has("municipio_codigo");
    const missingIbanOnly = form.get("resolver_iban_em_falta") === "true";
    if (missingIbanOnly && (!iban || file || removeLogo || corPrimaria || ["banco","titular_conta","numero_conta","kwik_chave"].some(key=>form.has(key)))) {
      return withNoStore(NextResponse.json({ok:false,error:"Indique apenas o IBAN em falta."},{status:400}),start);
    }
    let previousBanking: Database["public"]["Tables"]["escolas"]["Row"]["dados_pagamento"] | undefined;
    let nextLogoUrl: string | null | undefined;

    if (removeLogo) {
      nextLogoUrl = null;
    }

    if (file && typeof file !== "string") {
      const maxBytes = 2 * 1024 * 1024;
      const allowed = new Set(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]);
      if (!allowed.has(file.type)) {
        return withNoStore(
          NextResponse.json({ ok: false, error: "Formato inválido. Use PNG, JPG, WEBP ou SVG." }, { status: 400 }),
          start
        );
      }
      if (file.size > maxBytes) {
        return withNoStore(
          NextResponse.json({ ok: false, error: "Logo excede 2MB." }, { status: 400 }),
          start
        );
      }

      const ext = (file.name.split(".").pop() || "png").toLowerCase();
      const path = `escolas/${escolaId}/logo/${Date.now()}.${ext}`;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { error: uploadError } = await supabase.storage
        .from("school-branding")
        .upload(path, bytes, { contentType: file.type, upsert: true });

      if (uploadError) {
        return withNoStore(
          NextResponse.json({ ok: false, error: uploadError.message || "Falha no upload do logo." }, { status: 500 }),
          start
        );
      }

      const { data: pub } = supabase.storage.from("school-branding").getPublicUrl(path);
      nextLogoUrl = pub.publicUrl;
    }

    const patch: Record<string, unknown> = {};
    if (typeof nextLogoUrl !== "undefined") patch.logo_url = nextLogoUrl;
    if (corPrimaria) patch.cor_primaria = corPrimaria;
    if (hasDadosPagamentoFields) {
      const { data: escolaAtual, error: escolaAtualError } = await supabase
        .from("escolas")
        .select("dados_pagamento")
        .eq("id", escolaId)
        .maybeSingle();

      if (escolaAtualError) {
        return withNoStore(
          NextResponse.json({ ok: false, error: "Falha ao carregar os dados bancários actuais." }, { status: 500 }),
          start
        );
      }

      if (!escolaAtual) return withNoStore(NextResponse.json({ok:false,error:"Escola indisponível."},{status:404}),start);
      previousBanking = escolaAtual.dados_pagamento;
      const current = previousBanking && typeof previousBanking === "object" && !Array.isArray(previousBanking) ? previousBanking : {};
      if (missingIbanOnly && normalizeDadosPagamento(current).iban) {
        return withNoStore(NextResponse.json({ok:false,error:"O IBAN já foi registado. Actualize o estado da escola."},{status:409}),start);
      }
      // Preserve unknown fields and any field omitted by a contextual editor.
      patch.dados_pagamento = {
        ...current,
        ...(form.has("banco") ? {banco} : {}),
        ...(form.has("titular_conta") ? {titular_conta: titularConta} : {}),
        ...(form.has("iban") ? {iban} : {}),
        ...(form.has("numero_conta") ? {numero_conta: numeroConta} : {}),
        ...(form.has("kwik_chave") ? {kwik_chave: kwikChave} : {}),
      };
    }

    let territorioActual: Awaited<ReturnType<typeof lerTerritorioEscola>> | null = null;
    if (hasTerritorioFields) {
      territorioActual = await lerTerritorioEscola(supabase, escolaId);
      if (!territorioActual.disponivel) {
        return withNoStore(NextResponse.json({ ok: false, error: "A localização da escola ainda não está activada. Tente novamente após a actualização do sistema." }, { status: 409 }), start);
      }
      const validacao = validarTerritorioEscola({
        provinciaCodigo: form.get("provincia_codigo"),
        municipioCodigo: form.get("municipio_codigo"),
        actual: territorioActual,
        confirmarAlteracao: form.get("confirmar_alteracao_territorio") === "true",
      });
      if (!validacao.ok) {
        return withNoStore(NextResponse.json({ ok: false, error: validacao.error }, { status: validacao.status }), start);
      }
      patch.provincia_codigo = validacao.territorio.provinciaCodigo;
      patch.municipio_codigo = validacao.territorio.municipioCodigo;
    }

    if (Object.keys(patch).length === 0) {
      return withNoStore(NextResponse.json({ ok: false, error: "Nada para atualizar." }, { status: 400 }), start);
    }

    let update = supabase.from("escolas").update(patch).eq("id", escolaId);
    if (hasTerritorioFields && territorioActual) {
      update = territorioActual.provinciaCodigo == null
        ? update.is("provincia_codigo", null)
        : update.eq("provincia_codigo", territorioActual.provinciaCodigo);
      update = territorioActual.municipioCodigo == null
        ? update.is("municipio_codigo", null)
        : update.eq("municipio_codigo", territorioActual.municipioCodigo);
    }
    if (hasDadosPagamentoFields) {
      update = previousBanking == null ? update.is("dados_pagamento",null) : update.filter("dados_pagamento","eq",JSON.stringify(previousBanking));
    }
    const { data, error } = await update
      .select("id, nome, nif, endereco, logo_url, cor_primaria, plano_atual, created_at, status, aluno_portal_enabled, dados_pagamento")
      .maybeSingle();

    if (error) {
      return withNoStore(
        NextResponse.json({ ok: false, error: error.message || "Falha ao atualizar identidade." }, { status: 500 }),
        start
      );
    }

    if (!data) {
      return withNoStore(
        NextResponse.json(
          { ok: false, error: hasDadosPagamentoFields ? "Os dados bancários foram alterados ou estão indisponíveis. Actualize antes de guardar." : "Sem permissão para atualizar a identidade da escola." },
          { status: hasDadosPagamentoFields ? 409 : 403 }
        ),
        start
      );
    }
    const territorio = await lerTerritorioEscola(supabase, escolaId);
    return withNoStore(
      NextResponse.json({
        ok: true,
        data: {
          ...data,
          provincia_codigo: territorio.provinciaCodigo,
          municipio_codigo: territorio.municipioCodigo,
          provincia: territorio.provincia,
          municipio: territorio.municipio,
          territorio_disponivel: territorio.disponivel,
          dados_pagamento: normalizeDadosPagamento((data as { dados_pagamento?: unknown } | null)?.dados_pagamento),
        },
      }),
      start
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return withNoStore(NextResponse.json({ ok: false, error: message }, { status: 500 }), start);
  }
}
