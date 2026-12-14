import { POST as settle } from "../settle/route";
import { NextResponse } from "next/server";
import { z } from "zod";

export const dynamic = "force-dynamic";

const schema = z.object({
  escolaId: z.string().min(1).optional(),
  transacaoId: z.string().uuid(),
  alunoId: z.string().uuid(),
  mensalidadeId: z.string().uuid().nullish(),
});

// Legacy URL is an adapter, never an alternative writer.
export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Dados de conciliação inválidos." }, { status: 400 });
  const headers = new Headers(request.headers);
  headers.set("Content-Type", "application/json");
  headers.set("Idempotency-Key", `conciliacao:${parsed.data.transacaoId}`);
  return settle(new Request(request.url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      escolaId: parsed.data.escolaId,
      transacao_id: parsed.data.transacaoId,
      aluno_id: parsed.data.alunoId,
      mensalidade_id: parsed.data.mensalidadeId,
    }),
  }));
}
