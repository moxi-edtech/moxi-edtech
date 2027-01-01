import { NextResponse } from "next/server";
import { z } from "zod";
import { fichaSchema } from "@/lib/financeiro/funcionarios";
import { expedienteAccess } from "@/lib/secretaria/expediente";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const SEM_CACHE = { "Cache-Control": "private, no-store" };
const falha = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: SEM_CACHE });
const pedidoSchema = z.object({ q: z.string().max(100), filtro: z.enum(["actuais", "por_definir", "sairam"]), pagina: z.coerce.number().int().min(0).max(1000) });

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const pedido = pedidoSchema.safeParse({ q: query.get("q") ?? "", filtro: query.get("filtro") ?? "actuais", pagina: query.get("pagina") ?? "0" });
  if (!pedido.success) return falha(400, "Confirme a pesquisa.");
  try {
    const acesso = await expedienteAccess(query.get("escolaId") ?? "");
    if (!acesso.ok) return falha(acesso.status, "Sem permissão.");
    const { data, error } = await acesso.supabase.rpc("funcionarios_salario_listar", {
      p_escola_id: acesso.escolaId, p_pesquisa: pedido.data.q, p_filtro: pedido.data.filtro, p_pagina: pedido.data.pagina,
    });
    if (error?.code === "42501") return falha(403, "Sem permissão.");
    if (error || !data) throw error ?? new Error("Lista indisponível");
    return NextResponse.json({ ok: true, ...data }, { headers: SEM_CACHE });
  } catch {
    return falha(503, "Não foi possível carregar os funcionários.");
  }
}

export async function POST(request: Request) {
  const pedido = fichaSchema.safeParse(await request.json().catch(() => null));
  if (!pedido.success) return falha(400, "Confirme o nome, as datas, os números e os valores.");
  try {
    const ficha = pedido.data;
    const acesso = await expedienteAccess(ficha.escolaId);
    if (!acesso.ok) return falha(acesso.status, "Sem permissão.");
    const { error } = await acesso.supabase.rpc("funcionario_salario_guardar", {
      p_escola_id: acesso.escolaId, p_id: ficha.id, p_versao: ficha.versao, p_user_id: ficha.userId, p_nome: ficha.nome, p_funcao: ficha.funcao,
      p_entrada: ficha.entrada, p_saida: ficha.saida, p_tipo: ficha.salario?.tipo ?? null, p_valor: ficha.salario?.valor ?? null, p_desde: ficha.salario?.desde ?? null, p_corrige: ficha.salario?.corrige ?? null,
      p_extra: { nif: ficha.nif, inss: ficha.inss, descontaInss: ficha.descontaInss, alimentacao: ficha.alimentacao, transporte: ficha.transporte },
    });
    if (error?.code === "42501") return falha(403, "Sem permissão.");
    if (error?.code === "22023") return falha(400, "Confirme o nome, as datas, os números e os valores.");
    if (error?.code === "P0002") return falha(404, "Este funcionário já não está na escola.");
    if (error?.code === "23505") return falha(409, "Esta ficha foi alterada entretanto. Abra-a de novo.");
    if (error) throw error;
    return NextResponse.json({ ok: true }, { headers: SEM_CACHE });
  } catch {
    return falha(503, "Não foi possível guardar. Tente novamente.");
  }
}
