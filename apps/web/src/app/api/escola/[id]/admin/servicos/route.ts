import { NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { isServicePrice } from "@/lib/financeiro/service-price";
import { SERVICOS_ESCOLA_PADRAO } from "@/lib/secretaria/servicos-catalogo-padrao";
import { canonicalWriteRevalidation } from "@/lib/assist/write-revalidation-contract";
import { getDomainIntelligence } from "@/lib/assist/domain-intelligence";

export const dynamic = "force-dynamic";

const SERVICO_SELECT =
  "id, codigo, nome, descricao, valor_base, ativo, pode_bloquear_por_debito, exige_pagamento_antes_de_liberar, aceita_pagamento_pendente, exige_aprovacao";

type Payload = {
  action?: "install_defaults" | "update_price";
  expected_valor_base?: number | null;
  id?: string | null;
  codigo?: string;
  nome?: string;
  descricao?: string | null;
  valor_base?: number;
  ativo?: boolean;
  pode_bloquear_por_debito?: boolean;
  exige_pagamento_antes_de_liberar?: boolean;
  aceita_pagamento_pendente?: boolean;
  exige_aprovacao?: boolean;
};

export async function GET(req: Request, context: { params: Promise<{ id?: string }> }) {
  try {
    const { id } = await context.params;
    const { supabase, escolaId } = await resolveEscolaIdFromRequest(id ?? null);
    if (!escolaId) {
      return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
    }

    const code = new URL(req.url).searchParams.get("codigo");
    if (code !== null && (!code.trim() || code.length > 100)) return NextResponse.json({ok:false,error:"Código inválido."},{status:400});
    let query = supabase.from("servicos_escola").select(SERVICO_SELECT).eq("escola_id", escolaId);
    if (code !== null) query = query.eq("codigo",code);
    const {data,error} = await query.order("nome",{ascending:true}).order("id",{ascending:true}).limit(code===null?100:2);

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, items: data ?? [] },{headers:{"Cache-Control":"private, no-store"}});
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro ao listar serviços";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

async function resolveEscolaIdFromRequest(requestedId: string | null) {
  const supabase = await createRouteClient();
  const { data: userRes, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userRes.user) {
    return { supabase, escolaId: null };
  }
  const metadataEscolaId = (userRes.user.app_metadata as { escola_id?: string | null } | null)?.escola_id ?? null;
  const escolaId = await resolveEscolaIdForUser(
    supabase,
    userRes.user.id,
    requestedId ?? null,
    metadataEscolaId ? String(metadataEscolaId) : null
  );
  return { supabase, escolaId };
}

/** Post-write: attempt domain intelligence snapshot. Failure does not undo the write. */
async function postWriteRevalidation(supabase: Awaited<ReturnType<typeof createRouteClient>>, escolaId: string) {
  try {
    const intelligence = await getDomainIntelligence(supabase as any, escolaId, null);
    return canonicalWriteRevalidation(escolaId, {
      domainSnapshotVersion: intelligence.snapshot_version,
      anoLetivo: intelligence.ano_letivo,
    });
  } catch {
    return canonicalWriteRevalidation(escolaId);
  }
}

export async function POST(req: Request, context: { params: Promise<{ id?: string }> }) {
  try {
    const { id } = await context.params;
    const { supabase, escolaId } = await resolveEscolaIdFromRequest(id ?? null);
    if (!escolaId) {
      return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
    }

    const auth=await requireRoleInSchool({supabase,escolaId,roles:["admin","admin_escola","staff_admin","admin_financeiro","financeiro"],productContext:"k12"});
    if(auth.error)return auth.error;
    const payload = (await req.json()) as Payload;
    if (payload?.action === "install_defaults") {
      const { data: existing, error: existingError } = await supabase
        .from("servicos_escola")
        .select("codigo")
        .eq("escola_id", escolaId);

      if (existingError) {
        return NextResponse.json({ ok: false, error: existingError.message }, { status: 500 });
      }

      const existingCodes = new Set((existing ?? []).map((item) => String(item.codigo)));
      const missing = SERVICOS_ESCOLA_PADRAO.filter((item) => !existingCodes.has(item.codigo));

      if (missing.length > 0) {
        const { error: insertError } = await supabase.from("servicos_escola").insert(
          missing.map((item) => ({
            escola_id: escolaId,
            codigo: item.codigo,
            nome: item.nome,
            descricao: item.descricao,
            valor_base: item.valor_base,
            ativo: item.ativo,
            pode_bloquear_por_debito: item.pode_bloquear_por_debito,
            exige_pagamento_antes_de_liberar: item.exige_pagamento_antes_de_liberar,
            aceita_pagamento_pendente: item.aceita_pagamento_pendente,
            exige_aprovacao: item.exige_aprovacao,
          }))
        );

        if (insertError) {
          return NextResponse.json({ ok: false, error: insertError.message }, { status: 500 });
        }
      }

      const { data, error } = await supabase
        .from("servicos_escola")
        .select(SERVICO_SELECT)
        .eq("escola_id", escolaId)
        .order("nome", { ascending: true })
        .order("id", { ascending: true })
        .limit(100);

      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
      const revalidation = await postWriteRevalidation(supabase, escolaId);
      return NextResponse.json({ ok: true, inserted: missing.length, items: data ?? [], ...revalidation });
    }

    if (payload?.action === "update_price") {
      if (typeof payload.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.id) ||
        typeof payload.codigo !== "string" || !payload.codigo.trim() || typeof payload.ativo !== "boolean" ||
        !isServicePrice(payload.valor_base) || (payload.expected_valor_base !== null && !isServicePrice(payload.expected_valor_base))) {
        return NextResponse.json({ok:false,error:"Preço ou contexto inválido."},{status:422});
      }
      // Compare and set a single field. No stale metadata, flags or activation are overwritten.
      let update = supabase.from("servicos_escola").update({valor_base:payload.valor_base})
        .eq("id",payload.id).eq("escola_id",escolaId).eq("codigo",payload.codigo).eq("ativo",payload.ativo);
      update = payload.expected_valor_base === null ? update.is("valor_base",null) : update.eq("valor_base",payload.expected_valor_base);
      const {data,error} = await update.select(SERVICO_SELECT).maybeSingle();
      if(error)return NextResponse.json({ok:false,error:"Não foi possível guardar o preço."},{status:500});
      if(!data)return NextResponse.json({ok:false,error:"O serviço mudou ou já não está disponível. Actualize antes de guardar."},{status:409});
      // Successful price write is not resolution. Client must invalidate S4/S5 cache.
      const revalidation = await postWriteRevalidation(supabase, escolaId);
      return NextResponse.json({ok:true,item:data, ...revalidation});
    }

    if (!payload?.codigo?.trim() || !payload?.nome?.trim()) {
      return NextResponse.json({ ok: false, error: "Código e nome são obrigatórios" }, { status: 400 });
    }

    if(!isServicePrice(payload.valor_base))return NextResponse.json({ok:false,error:"Preço inválido."},{status:422});
    const baseData = {
      escola_id: escolaId,
      codigo: payload.codigo.trim(),
      nome: payload.nome.trim(),
      descricao: payload.descricao?.trim() || null,
      valor_base: Number(payload.valor_base ?? 0),
      ativo: payload.ativo ?? true,
      pode_bloquear_por_debito: Boolean(payload.pode_bloquear_por_debito),
      exige_pagamento_antes_de_liberar: Boolean(payload.exige_pagamento_antes_de_liberar),
      aceita_pagamento_pendente: Boolean(payload.aceita_pagamento_pendente),
      exige_aprovacao: Boolean(payload.exige_aprovacao),
    };

    if (payload.id) {
      const { data, error } = await supabase
        .from("servicos_escola")
        .update(baseData)
        .eq("id", payload.id)
        .eq("escola_id", escolaId)
        .select(SERVICO_SELECT)
        .maybeSingle();
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
      if(!data)return NextResponse.json({ok:false,error:"Serviço não encontrado ou sem permissão."},{status:404});
      const revalidation = await postWriteRevalidation(supabase, escolaId);
      return NextResponse.json({ ok: true, item: data, ...revalidation });
    }

    const { data, error } = await supabase
      .from("servicos_escola")
      .insert(baseData)
      .select(SERVICO_SELECT)
      .maybeSingle();
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    const revalidation = await postWriteRevalidation(supabase, escolaId);
    return NextResponse.json({ ok: true, item: data, ...revalidation });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro ao salvar serviço";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
