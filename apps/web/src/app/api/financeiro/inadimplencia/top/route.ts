// @kf2 allow-scan
import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveAcademicYearContext } from "@/lib/academic-year/context";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const querySchema = z.object({
  limit: z.string().optional(),
  ano_letivo_id: z.string().uuid().optional(),
});

export async function GET(request: Request) {
  try {
    const supabase = await supabaseServer();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const parsed = querySchema.safeParse({
      limit: searchParams.get("limit") || undefined,
      ano_letivo_id: searchParams.get("ano_letivo_id") || undefined,
    });

    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Parâmetros inválidos" }, { status: 400 });
    }

    const context = await resolveAcademicYearContext(supabase as any, {
      userId: user.id,
      requestedAcademicYearId: parsed.data.ano_letivo_id ?? null,
      operation: "READ",
    });
    const escolaId = context.escolaId;
    const limit = Math.min(Math.max(Number(parsed.data.limit ?? 5), 1), 20);

    // Use the existing tenant-scoped materialized read model instead of chaining
    // unbounded matriculas -> mensalidades -> vw_radar_inadimplencia .in() calls
    // (which exceed PostgREST URL/max_rows limits on large schools).
    const { data: topRows, error: radarError } = await (supabase as any)
      .from("vw_financeiro_inadimplencia_top_ano")
      .select("aluno_id, aluno_nome, valor_em_atraso, dias_em_atraso")
      .eq("escola_id", escolaId)
      .eq("ano_letivo_id", context.anoLetivoId)
      .order("valor_em_atraso", { ascending: false })
      .order("dias_em_atraso", { ascending: false })
      .order("aluno_id", { ascending: true })
      .limit(limit);

    if (radarError) {
      return NextResponse.json({ ok: false, error: radarError.message }, { status: 500 });
    }

    const data = (topRows ?? []).map((row: any) => ({
      aluno_id: row.aluno_id,
      aluno_nome: row.aluno_nome || "Aluno",
      valor_em_atraso: Number(row.valor_em_atraso ?? 0),
      dias_em_atraso: Number(row.dias_em_atraso ?? 0),
    }));

    return NextResponse.json(
      { ok: true, data },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
