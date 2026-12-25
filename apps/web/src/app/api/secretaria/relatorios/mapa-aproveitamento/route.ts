import { NextResponse } from "next/server";
import { authorizePedagogicalOperation, authorizeEscolaAction } from "@/lib/escola/disciplinas";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from "@/lib/academic-year/context";
import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read";
import { readVerifiedAcademicTrimesters, requireVerifiedTrimester } from "@/lib/academico/read-verified-academic-trimesters";
import { lerTerritorioEscola } from "@/lib/documentos/escolaTerritorio.server";
import { agruparMapaEstatistico, type TurmaMapaEstatisticoInput } from "@/lib/pdf/mapa-estatistico";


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
      // Uma só leitura até ao tecto de 200 turmas (antes: páginas de 50
      // sequenciais); contagem exacta mantém o mesmo erro acima do tecto.
      const result = await supabase.from("turmas")
        .select("id,nome,turma_codigo,turno,curso_id,classe_id,letra", { count: "exact" })
        .eq("escola_id", schoolId).eq("session_id", academicContext.anoLetivoId)
        .order("nome").order("id").range(0, 199);
      if (result.error) return { data: [], error: result.error };
      if ((result.count ?? 0) > 200) {
        throw new Error("Refine a selecção de turmas para consultar este relatório.");
      }
      return { data: result.data ?? [], error: null };
    }

    // Identidade da escola para o cabeçalho do mapa: derivada do tenant
    // autorizado no servidor, nunca de nome/província enviados pelo cliente.
    const [escolaRes, territorio, turmasRes, periodos] = await Promise.all([
      supabase.from("escolas").select("nome, logo_url").eq("id", escolaId).maybeSingle(),
      lerTerritorioEscola(supabase, escolaId),
      readClasses(escolaId),
      readVerifiedAcademicTrimesters(supabase, {
        escolaId, anoLetivoId: academicContext.anoLetivoId,
        yearBase: Number(academicContext.anoLetivoLabel.split("/")[0]),
      }),
    ]);
    const escola = {
      nome: escolaRes.data?.nome ?? null,
      logo_url: escolaRes.data?.logo_url ?? null,
      provincia_codigo: territorio.provinciaCodigo,
      municipio_codigo: territorio.municipioCodigo,
    };

    if (turmasRes.error) {
      console.error("mapa_aproveitamento_turmas_error", { code: turmasRes.error.code ?? null });
      return NextResponse.json({ ok: false, error: "Falha ao carregar turmas." }, { status: 500 });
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


    // Mapa Estatístico do Aproveitamento (modelo «Estatística Compilada»):
    // agrega todas as turmas do ano por área (curso) > classe > turma.
    // Notas pelo mesmo RPC canónico do mapa por turma; sexo e estado da
    // matrícula dos registos da escola. Sem dados inventados: turma sem
    // notas lançadas sai com positivas/negativas em branco (null).
    if (url.searchParams.get("estatistico") === "1") {
      const turmaRows = turmasRes.data ?? [];
      const [cursosRes, classesRes] = await Promise.all([
        supabase.from("cursos").select("id,nome").eq("escola_id", escolaId),
        supabase.from("classes").select("id,nome,numero").eq("ano_letivo_id", academicContext.anoLetivoId),
      ]);
      if (cursosRes.error || classesRes.error) {
        return NextResponse.json({ ok: false, error: "Falha ao carregar cursos e classes." }, { status: 500 });
      }
      const cursoNome = new Map((cursosRes.data ?? []).map((c: any) => [String(c.id), String(c.nome ?? "Sem área")]));
      const classeNome = new Map((classesRes.data ?? []).map((c: any) => [String(c.id), String(c.nome ?? (c.numero ? `${c.numero}.ª Classe` : "Sem classe"))]));

      const matriculas: Array<any> = [];
      const turmaIds = turmaRows.map((t: any) => String(t.id));
      for (let offset = 0; turmaIds.length; offset += 1000) {
        const res = await supabase.from("matriculas").select("id,turma_id,aluno_id,status", { count: "exact" })
          .eq("escola_id", escolaId).in("turma_id", turmaIds)
          .order("id").range(offset, offset + 999);
        if (res.error) return NextResponse.json({ ok: false, error: "Falha ao carregar matrículas." }, { status: 500 });
        matriculas.push(...(res.data ?? []));
        if (matriculas.length >= (res.count ?? 0)) break;
      }
      const sexoPorAluno = new Map<string, string | null>();
      const alunoIds = Array.from(new Set(matriculas.map((m) => String(m.aluno_id))));
      const alunoLotes: string[][] = [];
      for (let i = 0; i < alunoIds.length; i += 500) alunoLotes.push(alunoIds.slice(i, i + 500));
      const alunoRes = await Promise.all(alunoLotes.map((lote) =>
        supabase.from("alunos").select("id,sexo").eq("escola_id", escolaId).in("id", lote),
      ));
      for (const res of alunoRes) {
        if (res.error) return NextResponse.json({ ok: false, error: "Falha ao carregar alunos." }, { status: 500 });
        for (const a of res.data ?? []) sexoPorAluno.set(String((a as any).id), (a as any).sexo ?? null);
      }
      const sexoPorMatricula = new Map(matriculas.map((m) => [String(m.id), sexoPorAluno.get(String(m.aluno_id)) ?? null]));

      const inputs: TurmaMapaEstatisticoInput[] = [];
      for (let i = 0; i < turmaRows.length; i += 8) {
        const lote = turmaRows.slice(i, i + 8);
        const relatorios = await Promise.all(lote.map(async (turma: any) => {
          const { data: report, error: rpcError } = await (supabase as any).rpc("gerar_mapa_aproveitamento_turma", {
            p_escola_id: escolaId,
            p_turma_id: turma.id,
            p_periodo_letivo_id: periodoId || null,
          });
          if (rpcError) {
            console.error("mapa_aproveitamento_rpc_error", { code: rpcError.code ?? null });
            throw new Error("Não foi possível gerar o mapa estatístico. Tente novamente.");
          }
          return report ?? { colunas: [], linhas: [] };
        }));
        lote.forEach((turma: any, j: number) => {
          const report = relatorios[j];
          inputs.push({
            area: cursoNome.get(String(turma.curso_id)) ?? "Sem área",
            classe: classeNome.get(String(turma.classe_id)) ?? "Sem classe",
            turma: String(turma.letra || turma.nome || "Sem nome"),
            matriculas: matriculas
              .filter((m) => String(m.turma_id) === String(turma.id))
              .map((m) => ({ sexo: sexoPorMatricula.get(String(m.id)) ?? null, status: m.status ?? null })),
            colunas: report.colunas ?? [],
            linhas: (report.linhas ?? []).map((l: any) => ({
              matricula_id: String(l.matricula_id),
              sexo: sexoPorMatricula.get(String(l.matricula_id)) ?? null,
              notas: l.notas ?? {},
            })),
          });
        });
      }
      return NextResponse.json({
        ok: true, context: academicContext, escola,
        filtros: { turmas, periodos: periodoOptions },
        estatistico: { linhas: agruparMapaEstatistico(inputs) },
      });
    }

    if (!turmaId) {
      return NextResponse.json({ ok: true, context: academicContext, escola, filtros: { turmas, periodos: periodoOptions }, report: null });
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
      console.error("mapa_aproveitamento_rpc_error", { code: rpcError.code ?? null });
      return NextResponse.json({ ok: false, error: "Não foi possível gerar o mapa de aproveitamento. Tente novamente.", filtros: { turmas, periodos: periodoOptions } }, { status: 500 });
    }

    return NextResponse.json({ ok: true, context: academicContext, escola, filtros: { turmas, periodos: periodoOptions }, report: report ?? { colunas: [], linhas: [] } });
  } catch (error) {
    if (error instanceof CanonicalPeriodReadError) {
      return NextResponse.json({ ok: false, code: error.code, error: error.message }, { status: error.status });
    }
    if (error instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: error.message, code: error.code }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "";
    const known = message.startsWith("Não foi possível gerar o mapa") || message.startsWith("Refine a selecção");
    if (!known) console.error("mapa_aproveitamento_error", { name: error instanceof Error ? error.name : null });
    return NextResponse.json({ ok: false, error: known ? message : "Não foi possível gerar o mapa. Tente novamente." }, { status: 500 });
  }
}
