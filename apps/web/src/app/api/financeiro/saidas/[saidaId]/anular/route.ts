import { NextResponse } from "next/server";
import { z } from "zod";
import { motivoSchema, podeRegistarSaidas } from "@/lib/financeiro/saidas";
import { expedienteAccess } from "@/lib/secretaria/expediente";

export const dynamic = "force-dynamic";

const pedidoSchema = z.object({ escolaId: z.string().min(1), motivo: motivoSchema });
const falha = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: Request, { params }: { params: Promise<{ saidaId: string }> }) {
  try {
    const { saidaId } = await params;
    const pedido = pedidoSchema.safeParse(await request.json().catch(() => null));
    if (!z.string().uuid().safeParse(saidaId).success || !pedido.success) return falha(400, "Escreva o motivo da anulação.");
    const acesso = await expedienteAccess(pedido.data.escolaId);
    if (!acesso.ok) return falha(acesso.status, "Sem permissão.");
    if (!podeRegistarSaidas(acesso.roles)) return falha(403, "Sem permissão.");
    const { error } = await acesso.supabase.rpc("financeiro_saida_anular", { p_escola_id: acesso.escolaId, p_saida_id: saidaId, p_motivo: pedido.data.motivo });
    if (error?.code === "42501") return falha(403, "Sem permissão.");
    if (error?.code === "P0002") return falha(404, "Saída não encontrada.");
    if (error) return falha(503, "Não foi possível anular. Tente novamente.");
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return falha(500, "Não foi possível anular. Tente novamente.");
  }
}
