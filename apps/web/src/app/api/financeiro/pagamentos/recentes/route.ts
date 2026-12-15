// @kf2 allow-scan
import { NextResponse } from "next/server";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { AcademicYearContextError, resolveAcademicYearContext } from "@/lib/academic-year/context";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
  day_key: z.string().optional(),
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
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, searchParams.get("escolaId"));
    if (!escolaId) {
      return NextResponse.json({ ok: false, error: "Escola não identificada" }, { status: 403 });
    }

    const roleCheck = await requireRoleInSchool({ supabase: supabase as any, escolaId, roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP, "diretor"] });
    if (roleCheck.error) return roleCheck.error;
    const { data: tenantId, error: tenantError } = await supabase.rpc("current_tenant_escola_id");
    if (tenantError) return NextResponse.json({ ok: false, error: "Não foi possível confirmar o contexto da escola" }, { status: 503 });
    if (tenantId !== escolaId) return NextResponse.json({ ok: false, error: "A escola seleccionada não corresponde à sessão activa" }, { status: 403 });

    const parsed = querySchema.safeParse({
      limit: searchParams.get("limit") || undefined,
      day_key: searchParams.get("day_key") || undefined,
      ano_letivo_id: searchParams.get("ano_letivo_id") || undefined,
    });
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Parâmetros inválidos" }, { status: 400 });
    }

    const limit = parsed.data.limit ?? 20;
    const dayKey = parsed.data.day_key ?? new Date().toISOString().slice(0, 10);

    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedEscolaId: escolaId,
      requestedAcademicYearId: parsed.data.ano_letivo_id,
      operation: "READ",
    });
    // The canonical academic session comes from the enrolment, not the display year.
    // Joining in PostgREST avoids the row cap and oversized UUID IN requests.
    const { data, error } = await supabase
      .from("pagamentos")
      .select("id, aluno_id, valor_pago, metodo, status, created_at, mensalidade:mensalidades!pagamentos_mensalidade_id_fkey!inner(escola_id, matricula:matriculas!mensalidades_matricula_id_fkey!inner(escola_id, session_id))")
      .eq("escola_id", escolaId)
      .eq("day_key", dayKey)
      .eq("mensalidade.escola_id", escolaId)
      .eq("mensalidade.matricula.escola_id", escolaId)
      .eq("mensalidade.matricula.session_id", academicContext.anoLetivoId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit);

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true, data: (data ?? []).map(({ mensalidade: _mensalidade, ...row }) => row) });
  } catch (e) {
    if (e instanceof AcademicYearContextError) return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status });
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
