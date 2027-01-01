import { NextResponse } from "next/server";
import { z } from "zod";
import { SALARIOS_POR_PAGAMENTO } from "@/lib/financeiro/funcionarios";
import { pdfRecibosSalario, type ReciboSalario } from "@/lib/financeiro/recibo-salario";
import { mesSchema } from "@/lib/financeiro/saidas";
import { loadProvaLogo } from "@/lib/provas/loadLogo";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const SEM_CACHE = { "Cache-Control": "private, no-store" };
const falha = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: SEM_CACHE });

/** O recibo de uma pessoa ou, sem `id`, os de toda a gente paga nesse mês. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const mes = mesSchema.safeParse(query.get("mes"));
  const id = z.string().uuid().nullable().safeParse(query.get("id"));
  if (!mes.success || !id.success) return falha(400, "Escolha um mês.");
  try {
    const supabase = await supabaseServerTyped<any>();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return falha(401, "A sessão expirou. Volte a entrar.");
    const escolaId = await resolveEscolaIdForUser(supabase, user.id, query.get("escolaId") ?? "");
    if (!escolaId) return falha(403, "Sem permissão.");
    const recibos = new Map<string, ReciboSalario>();
    for (let pagina = 0; ; pagina++) {
      const { data, error } = await supabase.rpc("salarios_recibos", { p_escola_id: escolaId, p_mes: `${mes.data}-01`, p_funcionario_id: id.data, p_pagina: pagina });
      if (error?.code === "42501") return falha(403, "Sem permissão.");
      if (error || !data) throw error ?? new Error("Recibos indisponíveis");
      if (data.total > SALARIOS_POR_PAGAMENTO) return falha(413, `São mais de ${SALARIOS_POR_PAGAMENTO} recibos. Abra-os um a um.`);
      for (const recibo of data.recibos as ReciboSalario[]) recibos.set(recibo.id, recibo);
      if (!data.recibos.length || recibos.size >= data.total) break;
    }
    if (!recibos.size) return falha(404, "Este pagamento já não existe. Abra a lista de novo.");
    const escola = await supabase.from("escolas").select("nome,nif,endereco,logo_url").eq("id", escolaId).single();
    if (escola.error) throw escola.error;
    const pdf = await pdfRecibosSalario({
      recibos: [...recibos.values()], mes: mes.data,
      escola: { nome: escola.data.nome, nif: escola.data.nif, endereco: escola.data.endereco, logo: await loadProvaLogo(escola.data.logo_url, escolaId) },
    });
    return new NextResponse(Buffer.from(pdf), { headers: { ...SEM_CACHE, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${id.data ? "recibo" : "recibos"}-salario-${mes.data}.pdf"` } });
  } catch {
    return falha(503, "Não foi possível preparar o recibo. Tente novamente.");
  }
}
