import { NextResponse } from "next/server";
import { z } from "zod";
import { acessoLeituraFinanceira, falhaLeitura } from "@/lib/financeiro/leitura";
import { resolveAnoLetivoScope } from "@/lib/financeiro/resolveAnoLetivoScope";
import { daySchema, todayLuanda } from "@/lib/secretaria/expediente";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  day_key: daySchema.optional(),
  ano_letivo_id: z.string().uuid().optional(),
});

/** Totais do dia somados na base de dados; `data` é só a lista curta para consulta. */
export async function GET(request: Request) {
  try {
    const acesso = await acessoLeituraFinanceira(request);
    if (acesso.response) return acesso.response;
    const { supabase, escolaId, params } = acesso;
    const parsed = querySchema.safeParse({
      limit: params.get("limit") || undefined,
      day_key: params.get("day_key") || undefined,
      ano_letivo_id: params.get("ano_letivo_id") || undefined,
    });
    if (!parsed.success) return falhaLeitura("Parâmetros inválidos", 400);
    const dia = parsed.data.day_key ?? todayLuanda();
    const ano = await resolveAnoLetivoScope(supabase, escolaId, { anoLetivoId: parsed.data.ano_letivo_id });

    const [caixa, lista] = await Promise.all([
      supabase.rpc("financeiro_caixa_dia", { p_escola_id: escolaId, p_dia: dia, p_ano_letivo_id: ano?.id ?? null }),
      supabase.from("vw_pagamentos_recentes_humanized")
        .select("id, aluno_id, aluno_nome, valor_pago, metodo, metodo_label, status, status_label, created_at")
        .eq("escola_id", escolaId).eq("day_key", dia)
        .order("created_at", { ascending: false }).order("id").limit(parsed.data.limit),
    ]);
    if (caixa.error || !caixa.data || lista.error) {
      console.error("[financeiro/pagamentos-recentes]", caixa.error?.message ?? lista.error?.message);
      return falhaLeitura("Não foi possível carregar os pagamentos do dia.");
    }
    return NextResponse.json({ ok: true, caixa: caixa.data, data: lista.data ?? [] });
  } catch (e) {
    console.error("[financeiro/pagamentos-recentes]", e);
    return falhaLeitura("Não foi possível carregar os pagamentos do dia.");
  }
}
