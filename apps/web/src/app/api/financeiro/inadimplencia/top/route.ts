import { NextResponse } from "next/server";
import { z } from "zod";
import { acessoLeituraFinanceira, falhaLeitura } from "@/lib/financeiro/leitura";
import { readInadimplenciaTop } from "@/lib/server/dashboard-reads";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(20).default(5),
  ano_letivo_id: z.string().uuid().optional(),
});

export async function GET(request: Request) {
  try {
    const acesso = await acessoLeituraFinanceira(request);
    if (acesso.response) return acesso.response;
    const { supabase, escolaId, params } = acesso;
    const parsed = querySchema.safeParse({ limit: params.get("limit") || undefined, ano_letivo_id: params.get("ano_letivo_id") || undefined });
    if (!parsed.success) return falhaLeitura("Parâmetros inválidos", 400);
    const top = await readInadimplenciaTop(supabase, escolaId, parsed.data.ano_letivo_id ?? null, parsed.data.limit);
    if (!top) return falhaLeitura("Ano lectivo não encontrado", 400);
    return NextResponse.json({ ok: true, data: top.data });
  } catch (e) {
    console.error("[financeiro/inadimplencia-top]", e);
    return falhaLeitura("Não foi possível carregar os atrasos.");
  }
}
