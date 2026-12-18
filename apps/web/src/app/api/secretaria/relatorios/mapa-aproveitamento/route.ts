import { NextResponse } from "next/server";
import { authorizePedagogicalOperation, authorizeEscolaAction } from "@/lib/escola/disciplinas";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from "@/lib/academic-year/context";
import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read";
import { readVerifiedAcademicTrimesters, requireVerifiedTrimester } from "@/lib/academico/read-verified-academic-trimesters";


export const dynamic = "force-dynamic";

type TurmaOption = { id: string; nome: string; codigo: string | null; turno: string | null };
type PeriodoOption = { id: string; numero: number | null; tipo: string | null };

export async function GET(req: Request) {
  try {
    const supabase = await supabaseServer();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;

    if (!user) {
      return NextResponse.json({ ok: false, error: "Não autenticado." }, { status: 401 });
    }

    const url = new URL(req.url);
    const requestedEscolaId = url.searchParams.get("escola_id") || url.searchParams.get("escolaId");
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, requestedEscolaId);
    if (!escolaId) {
      return NextResponse.json({ ok: false, error: "Escola não encontrada para o utilizador." }, { status: 400 });
    }
    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: url.searchParams.get("ano_letivo_id"),
      requestedEscolaId: escolaId,
      operation: "READ",
    });
    const operation = await authorizePedagogicalOperation(supabase, escolaId, user.id, "reports.academic", []);
    const authz = operation.pedagogical ? operation : await authorizeEscolaAction(supabase, escolaId, user.id, ["configurar_escola"]);
    if (!authz.allowed) {
      return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 });
    }

    const turmaId = url.searchParams.get("turma_id");
    const periodoId = url.searchParams.get("periodo_letivo_id");
    if ((turmaId && !z.string().uuid().safeParse(turmaId).success) || (periodoId && !z.string().uuid().safeParse(periodoId).success)) {
      return NextResponse.json({ ok: false, error: "Selecção inválida." }, { status: 400 });
    }

    if (url.searchParams.get("modo") === "resumo") {
      if (periodoId) {
        const verified = await readVerifiedAcademicTrimesters(supabase, {
          escolaId, anoLetivoId: academicContext.anoLetivoId,
          yearBase: Number(academicContext.anoLetivoLabel.split("/")[0]),
        });
        requireVerifiedTrimester(verified, { id: periodoId });
      }
      if (turmaId) await assertAcademicYearEntity(supabase, {
        table: "turmas", entityId: turmaId, escolaId, anoLetivoId: academicContext.anoLetivoId,
      });
      const { data: resumo, error: summaryError } = await (supabase as any).rpc("klasse_mapa_aproveitamento_resumo_v1", {
        p_escola: escolaId, p_year: academicContext.anoLetivoId,
        p_periodo: periodoId || null, p_turma: turmaId || null,
      });
      if (summaryError) {
        const status = summaryError.code === "42501" ? 403 : summaryError.code === "22023" ? 400 : 503;
        return NextResponse.json({ ok: false, error: status === 403 ? "Sem permissão para este mapa." : "Resumo indisponível." }, { status });
      }
      if (!resumo || resumo.escola_id !== escolaId || resumo.ano_letivo_id !== academicContext.anoLetivoId ||
          resumo.periodo_letivo_id !== (periodoId || null) || !Array.isArray(resumo.linhas)) {
        return NextResponse.json({ ok: false, error: "Resumo indisponível." }, { status: 503 });
      }
      return NextResponse.json({ ok: true, context: academicContext, resumo },
        { headers: { "Cache-Control": "private, no-store" } });
    }

    async function readClasses(schoolId: string) {
      const rows: Array<{ id: string; nome: string | null; turma_codigo: string | null; turno: string | null }> = [];
      for (let offset = 0; offset < 200; offset += 50) {
        const result = await supabase.from("turmas").select("id,nome,turma_codigo,turno")
          .eq("escola_id", schoolId).eq("session_id", academicContext.anoLetivoId)
          .order("nome").order("id").range(offset, offset + 49);
        if (result.error) return { data: [], error: result.error };
        rows.push(...(result.data ?? []));
        if ((result.data ?? []).length < 50) return { data: rows, error: null };
      }
      throw new Error("Refine a selecção de turmas para consultar este relatório.");
    }

    const [turmasRes, periodos] = await Promise.all([
      readClasses(escolaId),
      readVerifiedAcademicTrimesters(supabase, {
        escolaId, anoLetivoId: academicContext.anoLetivoId,
        yearBase: Number(academicContext.anoLetivoLabel.split("/")[0]),
      }),
    ]);

    if (turmasRes.error) {
      return NextResponse.json({ ok: false, error: turmasRes.error.message }, { status: 500 });
    }


    const turmas: TurmaOption[] = (turmasRes.data ?? []).map((t: any) => ({
      id: String(t.id),
      nome: String(t.nome ?? "Sem nome"),
      codigo: t.turma_codigo ? String(t.turma_codigo) : null,
      turno: t.turno ? String(t.turno) : null,
    }));

    const periodoOptions: PeriodoOption[] = periodos.map((p) => ({
      id: String(p.id),
      numero: typeof p.numero === "number" ? p.numero : null,
      tipo: p.tipo ? String(p.tipo) : null,
    }));

    if (periodoId) {
      requireVerifiedTrimester(periodos, { id: periodoId });
    }

    if (!turmaId) {
      return NextResponse.json({ ok: true, context: academicContext, filtros: { turmas, periodos: periodoOptions }, report: null });
    }

    await assertAcademicYearEntity(supabase, {
      table: "turmas",
      entityId: turmaId,
      escolaId,
      anoLetivoId: academicContext.anoLetivoId,
    });

    const { data: report, error: rpcError } = await (supabase as any).rpc("gerar_mapa_aproveitamento_turma", {
      p_escola_id: escolaId,
      p_turma_id: turmaId,
      p_periodo_letivo_id: periodoId || null,
    });

    if (rpcError) {
      return NextResponse.json({ ok: false, error: rpcError.message, filtros: { turmas, periodos: periodoOptions } }, { status: 500 });
    }

    return NextResponse.json({ ok: true, context: academicContext, filtros: { turmas, periodos: periodoOptions }, report: report ?? { colunas: [], linhas: [] } });
  } catch (error) {
    if (error instanceof CanonicalPeriodReadError) {
      return NextResponse.json({ ok: false, code: error.code, error: error.message }, { status: error.status });
    }
    if (error instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: error.message, code: error.code }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Erro inesperado.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
