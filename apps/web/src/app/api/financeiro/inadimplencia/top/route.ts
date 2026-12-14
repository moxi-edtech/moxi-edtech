// @kf2 allow-scan
import { NextResponse } from "next/server";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabaseServer";
import { AcademicYearContextError, resolveAcademicYearContext } from "@/lib/academic-year/context";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(20).optional(),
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
      requestedEscolaId: searchParams.get("escolaId"),
      requestedAcademicYearId: parsed.data.ano_letivo_id ?? null,
      operation: "READ",
    });
    const escolaId = context.escolaId;
    const roleCheck = await requireRoleInSchool({ supabase: supabase as any, escolaId, roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP, "diretor"] });
    if (roleCheck.error) return roleCheck.error;
    const { data: tenantId, error: tenantError } = await supabase.rpc("current_tenant_escola_id");
    if (tenantError) return NextResponse.json({ ok: false, error: "Não foi possível confirmar o contexto da escola" }, { status: 503 });
    if (tenantId !== escolaId) return NextResponse.json({ ok: false, error: "A escola seleccionada não corresponde à sessão activa" }, { status: 403 });

    // This existing read model groups by student and academic session in SQL.
    // The KPI already counts this same source; no client-side truncated ranking.
    const { data, error } = await (supabase as any)
      .from("vw_financeiro_inadimplencia_top_ano")
      .select("aluno_id, aluno_nome, valor_em_atraso, dias_em_atraso")
      .eq("escola_id", escolaId)
      .eq("ano_letivo_id", context.anoLetivoId)
      .order("valor_em_atraso", { ascending: false })
      .order("dias_em_atraso", { ascending: false })
      .order("aluno_id", { ascending: true })
      .limit(parsed.data.limit ?? 5);
    if (error) return NextResponse.json({ ok: false, error: "Não foi possível carregar a inadimplência" }, { status: 503 });

    return NextResponse.json({
      ok: true,
      data: data ?? [],
    });
  } catch (e) {
    if (e instanceof AcademicYearContextError) return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status });
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
