import { NextResponse } from "next/server";
import { criarPdfBoletim } from "@/lib/aluno/boletimPdf";
import { getAlunoContext } from "@/lib/alunoContext";
import { resolveSelectedStudentId } from "@/lib/portalAlunoAuth";
import { AcademicYearContextError } from "@/lib/academic-year/context";
import { resolveBoletimMatricula } from "@/lib/aluno/resolveBoletimMatricula";
import { checkBoletimAccess } from "@/lib/aluno/boletimAccess";
import { loadBoletimAcompanhamento } from "@/lib/aluno/boletimNotas";
import { lerTerritorioEscola } from "@/lib/documentos/escolaTerritorio.server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request) {
  try {
    const { supabase, ctx } = await getAlunoContext();
    if (!ctx?.escolaId || !ctx.userId) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const authorizedIds = ctx.alunoIds;
    const selectedId = new URL(request.url).searchParams.get("studentId");
    if (selectedId && !authorizedIds.includes(selectedId)) return NextResponse.json({ ok: false, error: "Aluno não autorizado" }, { status: 403 });
    const alunoId = resolveSelectedStudentId({ selectedId, authorizedIds, fallbackId: ctx.alunoId });
    if (!alunoId) return NextResponse.json({ ok: false, error: "Aluno não autorizado" }, { status: 403 });

    const { matricula } = await resolveBoletimMatricula(supabase, {
      escolaId: ctx.escolaId, alunoId, userId: ctx.userId,
      anoLetivoId: new URL(request.url).searchParams.get("ano_letivo_id"),
    });
    if (!matricula?.id || !matricula.turma_id) return NextResponse.json({ ok: false, error: "Matrícula não encontrada" }, { status: 404 });

    const access = await checkBoletimAccess(supabase, { escolaId: ctx.escolaId, alunoId, matriculaId: matricula.id });
    if (access.error) return NextResponse.json({ ok: false, error: "Não foi possível verificar o pagamento do boletim." }, { status: 503 });
    if (!access.granted) return NextResponse.json({ ok: false, error: "Pague o boletim de notas e aguarde a validação da secretaria." }, { status: 403 });

    const [escolaResult, alunoResult, disciplinas, territorio] = await Promise.all([
      supabase.from("escolas").select("nome, nif, endereco, logo_url").eq("id", ctx.escolaId).maybeSingle(),
      supabase.from("alunos").select("nome").eq("id", alunoId).eq("escola_id", ctx.escolaId).maybeSingle(),
      loadBoletimAcompanhamento(supabase, { escolaId: ctx.escolaId, alunoId, matriculaId: matricula.id, turmaId: matricula.turma_id }),
      lerTerritorioEscola(supabase, ctx.escolaId),
    ]);
    if (escolaResult.error || alunoResult.error) throw new Error("Não foi possível consultar os dados do boletim.");

    const nomeAluno = alunoResult.data?.nome || "Aluno";
    const pdfBytes = await criarPdfBoletim({
      nomeAluno,
      escola: { ...(escolaResult.data ?? {}), provincia_codigo: territorio.provinciaCodigo, municipio_codigo: territorio.municipioCodigo },
      disciplinas,
      dataEmissao: new Date().toLocaleString("pt-AO", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Luanda" }),
    });
    return new NextResponse(pdfBytes as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="boletim_${nomeAluno.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error: unknown) {
    if (error instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Erro inesperado" }, { status: 500 });
  }
}
