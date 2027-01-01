import { NextResponse } from "next/server";
import { z } from "zod";
import { proofResponse } from "@/lib/financeiro/proof-response";
import { podeVerSaidas } from "@/lib/financeiro/saidas";
import { expedienteAccess } from "@/lib/secretaria/expediente";

export const dynamic = "force-dynamic";

const falha = (status: number) => new NextResponse("Recibo indisponível.", { status, headers: { "Cache-Control": "private, no-store", "Content-Type": "text/plain; charset=utf-8" } });

export async function GET(request: Request, { params }: { params: Promise<{ saidaId: string }> }) {
  try {
    const { saidaId } = await params;
    if (!z.string().uuid().safeParse(saidaId).success) return falha(400);
    const acesso = await expedienteAccess(new URL(request.url).searchParams.get("escolaId") ?? "");
    if (!acesso.ok) return falha(acesso.status);
    if (!podeVerSaidas(acesso.roles)) return falha(403);
    const { data: saida, error } = await acesso.supabase.from("financeiro_saidas").select("comprovativo_path")
      .eq("escola_id", acesso.escolaId).eq("id", saidaId).maybeSingle();
    if (error || !saida?.comprovativo_path?.startsWith(`${acesso.escolaId}/saidas/`)) return falha(404);
    const { data: recibo, error: leitura } = await acesso.supabase.storage.from("billing-proofs").download(saida.comprovativo_path);
    if (leitura || !recibo) return falha(404);
    return proofResponse(recibo);
  } catch {
    return falha(500);
  }
}
