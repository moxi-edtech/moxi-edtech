import { NextResponse } from "next/server";
import { pagamentoSchema } from "@/lib/financeiro/funcionarios";
import { mesSchema } from "@/lib/financeiro/saidas";
import { expedienteAccess } from "@/lib/secretaria/expediente";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const SEM_CACHE = { "Cache-Control": "private, no-store" };
const falha = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: SEM_CACHE });

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const mes = mesSchema.safeParse(query.get("mes"));
  const pagina = Number(query.get("pagina") ?? "0");
  if (!mes.success || !Number.isInteger(pagina) || pagina < 0 || pagina > 100) return falha(400, "Escolha um mês.");
  try {
    const acesso = await expedienteAccess(query.get("escolaId") ?? "");
    if (!acesso.ok) return falha(acesso.status, "Sem permissão.");
    const { data, error } = await acesso.supabase.rpc("salarios_do_mes", { p_escola_id: acesso.escolaId, p_mes: `${mes.data}-01`, p_pagina: pagina });
    if (error?.code === "42501") return falha(403, "Sem permissão.");
    if (error || !data) throw error ?? new Error("Salários indisponíveis");
    return NextResponse.json({ ok: true, ...data }, { headers: SEM_CACHE });
  } catch {
    return falha(503, "Não foi possível carregar os salários.");
  }
}

export async function POST(request: Request) {
  const pedido = pagamentoSchema.safeParse(await request.json().catch(() => null));
  if (!pedido.success) return falha(400, "Confirme os valores e a data.");
  try {
    const { escolaId: escola, pedido: numero, mes, dia, metodo, linhas } = pedido.data;
    const acesso = await expedienteAccess(escola);
    if (!acesso.ok) return falha(acesso.status, "Sem permissão.");
    const { error } = await acesso.supabase.rpc("salarios_pagar", { p_escola_id: acesso.escolaId, p_request_id: numero, p_mes: mes, p_dia: dia, p_metodo: metodo, p_linhas: linhas });
    if (error?.code === "42501") return falha(403, "Sem permissão.");
    if (error?.code === "22023") return falha(400, "Confirme os valores e a data.");
    if (error?.code === "P0002" || error?.code === "55000") return falha(409, "A lista mudou entretanto. Abra-a de novo.");
    if (error?.code === "23505") return falha(409, "Alguns destes salários já foram pagos. Abra a lista de novo.");
    if (error) throw error;
    return NextResponse.json({ ok: true }, { headers: SEM_CACHE });
  } catch {
    return falha(503, "Não foi possível registar o pagamento. Tente novamente.");
  }
}
