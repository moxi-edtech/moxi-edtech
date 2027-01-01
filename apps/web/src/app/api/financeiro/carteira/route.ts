import { NextResponse } from "next/server";

import { supabaseServerTyped } from "@/lib/supabaseServer";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_RELATORIOS_FINANCEIROS_ROLE_GROUP } from "@/lib/roles";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { resolveAcademicYearContext } from "@/lib/academic-year/context";
import { limparPesquisa } from "@/lib/financeiro/pesquisa-pagamentos";
import { ehSituacaoCobranca } from "@/lib/financeiro/situacoes-cobranca";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 50;
// Os alunos da situação seguem no filtro da consulta; acima disto recusa-se, nunca se corta a lista.
const MAX_ALUNOS_POR_SITUACAO = 200;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FINANCIAL_STATUSES = new Set(["sem_lancamentos", "regular", "pendente", "atrasado"]);
const RISK_STATUSES = new Set(["sem_risco", "recente", "atencao", "critico"]);

const parseBoundedInteger = (
  value: string | null,
  fallback: number,
  minimum: number,
  maximum: number
) => {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, parsed));
};

const validUuid = (value: string | null) =>
  value && UUID_PATTERN.test(value) ? value : null;

export async function GET(request: Request) {
  try {
    const supabase = await supabaseServerTyped();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json(
        { ok: false, error: "Não autenticado" },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    const { searchParams } = new URL(request.url);
    const metadataEscolaId =
      (user.app_metadata as { escola_id?: string | null } | null)?.escola_id ?? null;
    const requestedEscolaId =
      searchParams.get("escola_id") || searchParams.get("escolaId") || null;
    const escolaId = await resolveEscolaIdForUser(
      supabase as never,
      user.id,
      requestedEscolaId,
      metadataEscolaId ? String(metadataEscolaId) : null
    );

    if (!escolaId) {
      return NextResponse.json(
        { ok: false, error: "Perfil sem escola vinculada" },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }

    const { error: roleError } = await requireRoleInSchool({
      supabase: supabase as any,
      escolaId,
      roles: [...K12_RELATORIOS_FINANCEIROS_ROLE_GROUP],
    });
    if (roleError) return roleError;

    const academicContext = await resolveAcademicYearContext(supabase as any, {
      userId: user.id,
      requestedEscolaId: escolaId,
      requestedAcademicYearId: searchParams.get("ano_letivo_id"),
      operation: "READ",
    });
    const academicYear = Number(academicContext.anoLetivoLabel.slice(0, 4));

    const page = parseBoundedInteger(searchParams.get("page"), 1, 1, 100_000);
    const limit = parseBoundedInteger(searchParams.get("limit"), DEFAULT_LIMIT, 1, MAX_LIMIT);
    const offset = (page - 1) * limit;
    const status = searchParams.get("status");
    const risco = searchParams.get("risco");
    const turmaId = validUuid(searchParams.get("turma_id"));
    const classeId = validUuid(searchParams.get("classe_id"));
    const cursoId = validUuid(searchParams.get("curso_id"));
    const alunoId = validUuid(searchParams.get("aluno_id"));
    const busca = limparPesquisa(searchParams.get("q"));
    const situacao = searchParams.get("situacao");

    let query = supabase
      .from("vw_financeiro_carteira_alunos" as never)
      .select("*", { count: "exact" })
      .eq("escola_id", escolaId);

    if (status && FINANCIAL_STATUSES.has(status)) {
      query = query.eq("status_financeiro", status);
    }
    if (risco && RISK_STATUSES.has(risco)) {
      query = query.eq("status_risco", risco);
    }
    if (turmaId) query = query.eq("turma_id", turmaId);
    if (classeId) query = query.eq("classe_id", classeId);
    if (cursoId) query = query.eq("curso_id", cursoId);
    if (alunoId) query = query.eq("aluno_id", alunoId);
    query = query.eq("ano_letivo", academicYear);
    if (busca) query = query.or(`nome_aluno.ilike.%${busca}%,responsavel.ilike.%${busca}%,numero_matricula.ilike.%${busca}%`);

    const casos = () => (supabase as any)
      .from("financeiro_cobranca_cases")
      .select("aluno_id, status_operacional", { count: "exact" })
      .eq("escola_id", escolaId);
    if (ehSituacaoCobranca(situacao)) {
      const porContactar = situacao === "novo";
      const filtro = porContactar ? casos().neq("status_operacional", "novo") : casos().eq("status_operacional", situacao);
      const { data: marcados, error: marcadosError, count: totalMarcados } = await filtro
        .order("aluno_id")
        .limit(MAX_ALUNOS_POR_SITUACAO);
      if (marcadosError) throw marcadosError;
      if ((totalMarcados ?? 0) > MAX_ALUNOS_POR_SITUACAO) {
        return NextResponse.json(
          { ok: false, error: "Há demasiados alunos nesta situação. Pesquise pelo nome ou pela turma." },
          { status: 422, headers: { "Cache-Control": "no-store" } }
        );
      }
      const ids = (marcados ?? []).map((caso: { aluno_id: string }) => caso.aluno_id);
      if (!porContactar) query = query.in("aluno_id", ids);
      else if (ids.length) query = query.not("aluno_id", "in", `(${ids.join(",")})`);
    }

    const { data, error, count } = await query
      .order("status_financeiro", { ascending: true })
      .order("dias_maximo_atraso", { ascending: false })
      .order("nome_aluno", { ascending: true })
      .order("aluno_id", { ascending: true })
      .range(offset, offset + limit - 1);

    if (error) {
      console.error("Erro ao consultar carteira financeira:", error.message);
      return NextResponse.json(
        { ok: false, error: "Não foi possível carregar a carteira financeira" },
        { status: 500, headers: { "Cache-Control": "no-store" } }
      );
    }

    const linhas = (data ?? []) as Array<{ aluno_id: string }>;
    const { data: situacoes, error: situacoesError } = linhas.length
      ? await casos().in("aluno_id", linhas.map((linha) => linha.aluno_id)).limit(MAX_LIMIT)
      : { data: [], error: null };
    if (situacoesError) console.error("Erro ao ler a situação das cobranças:", situacoesError.message);
    const situacaoPorAluno = new Map<string, string>(
      (situacoes ?? []).map((caso: { aluno_id: string; status_operacional: string }) => [caso.aluno_id, caso.status_operacional])
    );

    const total = count ?? 0;
    return NextResponse.json(
      {
        ok: true,
        // null = situação indisponível; «novo» só quando a leitura confirmou que não há registo.
        items: linhas.map((linha) => ({ ...linha, situacao: situacoesError ? null : situacaoPorAluno.get(linha.aluno_id) ?? "novo" })),
        anoLetivoId: academicContext.anoLetivoId,
        podeEscrever: academicContext.mode === "CURRENT",
        smsEnabled: process.env.KLASSE_CONNECT_ENABLED === "true" && process.env.KLASSE_CONNECT_QUEUE_ENABLED === "true" && process.env.KLASSE_CONNECT_FINANCE_ENABLED === "true",
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Erro inesperado na carteira financeira:", error);
    return NextResponse.json(
      { ok: false, error: "Erro interno" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
