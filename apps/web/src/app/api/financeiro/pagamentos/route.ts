import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabaseServer";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { aplicarFiltroPagamentos, filtrarPeriodoPagamentos, lerFiltroPagamentos, lerRecebidoNoMes, mesDoPeriodo, somarRecebidoFiltrado } from "@/lib/financeiro/periodo-pagamentos";
import { todayLuanda } from "@/lib/secretaria/expediente";
import { limparPesquisa, pesquisarPagamentos } from "@/lib/financeiro/pesquisa-pagamentos";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type LookupError = { message: string } | null;
type AlunoLookupRow = { id: string; nome: string | null };
type MensalidadeLookupRow = {
  id: string;
  mes_referencia: number | null;
  ano_referencia: number | null;
};

type PagamentoRow = {
  id: string;
  aluno_id: string | null;
  mensalidade_id: string | null;
  status: string;
  valor_pago: number;
  metodo: string;
  reference: string | null;
  referencia: string | null;
  created_at: string | null;
};

type LookupResult<T> = {
  data: T[];
  error: LookupError;
};

export async function GET(req: Request) {
  try {
    const s = await supabaseServer();
    const { data: userRes } = await s.auth.getUser();
    const url = new URL(req.url);
    const escolaId = userRes?.user ? await resolveEscolaIdForUser(s, userRes.user.id, url.searchParams.get("escola_id")) : null;
    if (!escolaId) return NextResponse.json({ ok: false, items: [] }, { status: 401 });

    const { error: roleError } = await requireRoleInSchool({
      supabase: s as any,
      escolaId,
      roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP, "admin_secretaria", "diretor"],
    });
    if (roleError) return roleError;

    const q = limparPesquisa(url.searchParams.get("q"));
    const days = url.searchParams.get("days") || "30";
    const alunoId = url.searchParams.get("aluno_id") || "";
    const umAluno = /^[0-9a-fA-F-]{36}$/.test(alunoId);
    const status = url.searchParams.get("status") || "";

    const hoje = todayLuanda();
    const mesPedido = mesDoPeriodo(days, hoje);
    const filtro = lerFiltroPagamentos(url.searchParams);
    const consultaBase = () => {
      let query = s
        .from("pagamentos")
        .select("id, aluno_id, mensalidade_id, status, valor_pago, metodo, reference, referencia, created_at")
        .eq("escola_id", escolaId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(50);
      query = aplicarFiltroPagamentos(filtrarPeriodoPagamentos(applyKf2ListInvariants(query, { defaultLimit: 50 }), days, hoje), filtro);
      if (umAluno) query = query.eq("aluno_id", alunoId);
      if (status === "realizados") query = query.in("status", ["settled", "concluido", "pago"]);
      return query;
    };

    const [{ data: pagamentoRows, error }, mes, regras] = await Promise.all([
      pesquisarPagamentos<PagamentoRow>(s, escolaId, q, 50, consultaBase),
      // O mesmo número do cartão do painel; a lista mostra só os 50 mais recentes.
      mesPedido ? (filtro.metodo || filtro.tipo ? somarRecebidoFiltrado(s, escolaId, mesPedido, filtro) : lerRecebidoNoMes(s, escolaId, `${mesPedido}-01`)) : undefined,
      // A janela de cobrança precisa de saber se esta escola recebe em partes. Sem resposta, não recebe.
      umAluno ? (s as any).from("configuracoes_financeiro").select("aceita_pagamento_parcial").eq("escola_id", escolaId).maybeSingle() : undefined,
    ]);
    if (error) return NextResponse.json({ ok: false, error }, { status: 400 });

    const alunoIds = Array.from(
      new Set(pagamentoRows.map((row) => row.aluno_id).filter((id): id is string => Boolean(id)))
    );
    const mensalidadeIds = Array.from(
      new Set(pagamentoRows.map((row) => row.mensalidade_id).filter((id): id is string => Boolean(id)))
    );

    const loadAlunos = async (): Promise<LookupResult<AlunoLookupRow>> => {
      if (alunoIds.length === 0) return { data: [], error: null };
      const result = await s
        .from("alunos")
        .select("id,nome")
        .eq("escola_id", escolaId)
        .in("id", alunoIds)
        .order("id", { ascending: true })
        .limit(50);
      return { data: result.data ?? [], error: result.error };
    };

    const loadMensalidades = async (): Promise<LookupResult<MensalidadeLookupRow>> => {
      if (mensalidadeIds.length === 0) return { data: [], error: null };
      const result = await s
        .from("mensalidades")
        .select("id,mes_referencia,ano_referencia")
        .eq("escola_id", escolaId)
        .in("id", mensalidadeIds)
        .order("id", { ascending: true })
        .limit(50);
      return { data: result.data ?? [], error: result.error };
    };

    const [alunosResult, mensalidadesResult] = await Promise.all([
      loadAlunos(),
      loadMensalidades(),
    ]);

    if (alunosResult.error || mensalidadesResult.error) {
      return NextResponse.json(
        {
          ok: false,
          error: alunosResult.error?.message || mensalidadesResult.error?.message || "Falha ao contextualizar pagamentos",
        },
        { status: 400 }
      );
    }

    const alunosById = new Map(
      (alunosResult.data ?? []).map((aluno) => [aluno.id, aluno.nome || "Aluno sem nome"])
    );
    const mensalidadesById = new Map(
      (mensalidadesResult.data ?? []).map((mensalidade) => [mensalidade.id, mensalidade])
    );
    const items = pagamentoRows.map((row) => {
      const mensalidade = row.mensalidade_id
        ? mensalidadesById.get(row.mensalidade_id)
        : null;
      return {
        ...row,
        aluno_nome: row.aluno_id ? alunosById.get(row.aluno_id) ?? null : null,
        mes_referencia: mensalidade?.mes_referencia ?? null,
        ano_referencia: mensalidade?.ano_referencia ?? null,
        referencia: row.reference ?? row.referencia ?? null,
      };
    });
    return NextResponse.json({ ok: true, items, mes, ...(umAluno ? { aceita_parcial: regras?.data?.aceita_pagamento_parcial === true } : {}) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
