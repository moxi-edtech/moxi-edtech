import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizePedagogicalOperation } from "@/lib/escola/disciplinas";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { executarValidacoesFechamento } from "../validacoes/engine";
import type { Database } from "~types/supabase";
import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const QuerySchema = z.object({
  acao: z.enum(["fechar_trimestre", "fechar_ano"]),
  ano_letivo_id: z.string().uuid(),
  periodo_letivo_id: z.string().uuid().optional(),
  turma_ids: z.string().optional(),
  format: z.enum(["json", "csv"]).optional(),
});

export async function GET(req: Request) {
  try {
    const supabase = await supabaseServerTyped<Database>();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, new URL(req.url).searchParams.get("escola_id") ?? undefined);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola inválida" }, { status: 403 });
    const authz = await authorizePedagogicalOperation(supabase as any, escolaId, user.id, "academic.close",
      ["admin","admin_escola","staff_admin","admin_financeiro","diretor"]);
    if (!authz.allowed) {
      return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 });
    }

    const url = new URL(req.url);
    const parsed = QuerySchema.safeParse({
      acao: url.searchParams.get("acao"),
      ano_letivo_id: url.searchParams.get("ano_letivo_id"),
      periodo_letivo_id: url.searchParams.get("periodo_letivo_id") || undefined,
      turma_ids: url.searchParams.get("turma_ids") || undefined,
      format: (url.searchParams.get("format") as "json" | "csv" | null) ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message ?? "Parâmetros inválidos" }, { status: 400 });
    }

    const turmaIds = parsed.data.turma_ids?.split(",").map((x) => x.trim()).filter(Boolean) ?? [];

    const relatorio = await executarValidacoesFechamento({
      supabase,
      escolaId,
      acao: parsed.data.acao,
      anoLetivoId: parsed.data.ano_letivo_id,
      periodoLetivoId: parsed.data.periodo_letivo_id,
      turmaIds,
    });

    if (parsed.data.format === "csv") {
      const header = "id,regra,severidade,turma_id,matricula_id,aluno_id,mensagem";
      const lines = relatorio.pendencias.map((p) =>
        [p.id, p.regra, p.severidade, p.turma_id ?? "", p.matricula_id ?? "", p.aluno_id ?? "", JSON.stringify(p.mensagem)]
          .map((x) => String(x).replace(/\n/g, " "))
          .join(",")
      );
      return new NextResponse([header, ...lines].join("\n"), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename=relatorio_sanidade_${parsed.data.acao}.csv`,
        },
      });
    }

    // Nome legível da turma para a lista de pendências: o identificador
    // interno nunca é apresentado ao director. Falha de leitura degrada
    // para ausência de nome, sem inventar nem expor o id.
    const turmaIdsPendentes = [...new Set(relatorio.pendencias.map((p) => p.turma_id).filter(Boolean))] as string[];
    let turmaNomes = new Map<string, string>();
    if (turmaIdsPendentes.length) {
      const { data: turmas, error: turmasError } = await (supabase as any)
        .from("turmas").select("id,nome").eq("escola_id", escolaId).in("id", turmaIdsPendentes);
      if (!turmasError && Array.isArray(turmas)) {
        turmaNomes = new Map(turmas.filter((t: any) => t?.id && t?.nome).map((t: any) => [t.id, t.nome]));
      }
    }
    const relatorioLegivel = {
      ...relatorio,
      pendencias: relatorio.pendencias.map((p) => ({
        ...p,
        turma_nome: p.turma_id ? turmaNomes.get(p.turma_id) ?? null : null,
      })),
    };
    return NextResponse.json({ ok: true, relatorio: relatorioLegivel });
  } catch (error) {
    if (error instanceof CanonicalPeriodReadError) {
      return NextResponse.json({ ok: false, code: error.code, error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
