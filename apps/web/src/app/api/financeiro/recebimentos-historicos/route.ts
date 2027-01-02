import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])-01$/);
const line = z.object({
  processo: z.string().regex(/^[0-9A-Za-z._/-]{1,60}$/),
  competencia: month,
  valor: z.number().finite().positive().max(999999999999.99),
  linha: z.number().int().positive().max(9999999),
});
const input = z.object({
  escola_id: z.string().min(1).max(200),
  ano_letivo_id: z.string().uuid(),
  fonte: z.string().trim().min(1).max(255),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  competencia_final: month,
  linhas: z.array(line).min(1).max(12000),
  confirmar: z.boolean(),
});
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

function failure(code?: string) {
  if (code === "42501") return json({ error: "Sem autorização para consultar ou importar estes recebimentos." }, 403);
  if (code === "23505" || code === "23514") return json({ error: "Existem registos ou cobranças incompatíveis. Reveja o lote antes de importar." }, 409);
  if (code === "22023") return json({ error: "Confirme os meses, os valores e o ano lectivo." }, 400);
  return json({ error: "Não foi possível consultar os recebimentos anteriores. Tente novamente." }, 503);
}

async function context(escolaParam: string | null) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: json({ error: "Sessão expirada." }, 401) } as const;
  const escolaId = await resolveEscolaIdForUser(supabase, user.id, escolaParam);
  if (!escolaId) return { error: json({ error: "Escola não autorizada." }, 403) } as const;
  return { supabase, escolaId } as const;
}

export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams;
    const parsed = z.object({
      mes: month.nullable(),
      busca: z.string().max(100).nullable(),
      offset: z.coerce.number().int().min(0).max(100000),
    }).safeParse({ mes: q.get("mes"), busca: q.get("q"), offset: q.get("offset") ?? 0 });
    if (!parsed.success) return json({ error: "Filtros inválidos." }, 400);
    const ctx = await context(q.get("escola_id"));
    if ("error" in ctx && ctx.error) return ctx.error;
    const { data, error } = await (ctx.supabase! as any).rpc("financeiro_ler_historico_v1", {
      p_escola: ctx.escolaId, p_mes: parsed.data.mes, p_q: parsed.data.busca, p_offset: parsed.data.offset, p_limit: 50,
    });
    return error ? failure(error.code) : json(data);
  } catch {
    return failure();
  }
}

export async function POST(request: Request) {
  try {
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: "Ficheiro inválido. Confirme o formato da importação." }, 400);
    const v = parsed.data;
    const ctx = await context(v.escola_id);
    if ("error" in ctx && ctx.error) return ctx.error;
    const { data, error } = await (ctx.supabase! as any).rpc("financeiro_importar_historico_v1", {
      p_escola: ctx.escolaId, p_ano: v.ano_letivo_id, p_fim: v.competencia_final, p_fonte: v.fonte,
      p_sha: v.sha256, p_linhas: v.linhas, p_confirmar: v.confirmar,
    });
    if (error) return failure(error.code);
    return json(data, data?.ok === false ? 409 : 200);
  } catch {
    return failure();
  }
}
