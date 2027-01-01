import { NextResponse } from "next/server";
import { AcademicYearContextError, resolveAcademicYearScope } from "@/lib/academic-year/context";
import { requireRoleInSchool } from "@/lib/authz";
import { escolherMes, somarTurmas, type TurmaDoMes } from "@/lib/financeiro/propinas-mes";
import { K12_RELATORIOS_FINANCEIROS_ROLE_GROUP } from "@/lib/roles";
import { todayLuanda } from "@/lib/secretaria/expediente";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";

const responder = (corpo: Record<string, unknown>, status = 200) =>
  NextResponse.json(corpo, { status, headers: { "Cache-Control": "no-store" } });

/** Propinas que vencem num mês do ano lectivo, com as turmas de maior atraso primeiro. */
export async function GET(req: Request) {
  try {
    const supabase = await supabaseServerTyped<any>();
    const { data: userRes } = await supabase.auth.getUser();
    if (!userRes?.user) return responder({ ok: false, error: "Não autenticado" }, 401);

    const { searchParams } = new URL(req.url);
    const escolaId = await resolveEscolaIdForUser(supabase, userRes.user.id, searchParams.get("escola_id"));
    if (!escolaId) return responder({ ok: false, error: "Perfil sem escola vinculada" }, 403);

    const { error: roleError } = await requireRoleInSchool({
      supabase: supabase as any,
      escolaId,
      roles: [...K12_RELATORIOS_FINANCEIROS_ROLE_GROUP],
    });
    if (roleError) return roleError;

    const mesPedido = searchParams.get("mes");
    if (mesPedido !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(mesPedido)) return responder({ ok: false, error: "Mês inválido." }, 400);

    const ano = await resolveAcademicYearScope(supabase, {
      escolaId,
      requestedAcademicYearId: searchParams.get("ano_letivo_id"),
      operation: "READ",
    });

    const [mesesRes, escolaRes] = await Promise.all([
      supabase.from("vw_financeiro_kpis_mes_ano").select("mes_ref")
        .eq("escola_id", escolaId).eq("ano_letivo_id", ano.id).gt("previsto_total", 0)
        .order("mes_ref", { ascending: true }).limit(24),
      supabase.from("escolas").select("nome").eq("id", escolaId).maybeSingle(),
    ]);
    if (mesesRes.error) throw mesesRes.error;
    if (escolaRes.error) throw escolaRes.error;

    const meses = (mesesRes.data ?? []).map((linha: { mes_ref: string }) => linha.mes_ref.slice(0, 7));
    const mes = mesPedido ?? escolherMes(meses, todayLuanda().slice(0, 7));
    const base = { ok: true, escola: escolaRes.data?.nome ?? null, ano: { id: ano.id, ano: ano.ano }, meses, mes };
    if (!mes) return responder({ ...base, turmas: [], total: somarTurmas([]) });

    const { data, error } = await supabase.rpc("get_propinas_do_mes_por_turma", {
      p_escola_id: escolaId, p_ano_letivo_id: ano.id, p_mes: `${mes}-01`,
    });
    if (error) throw error;
    const turmas: TurmaDoMes[] = (data ?? []).map((linha: Record<string, any>) => ({
      id: linha.turma_id,
      nome: linha.turma_nome,
      classe: linha.classe_nome,
      alunos: Number(linha.alunos),
      alunosEmAtraso: Number(linha.alunos_em_atraso),
      previsto: Number(linha.previsto_total),
      pago: Number(linha.pago_total),
      emAtraso: Number(linha.em_atraso_total),
    }));
    return responder({ ...base, turmas, total: somarTurmas(turmas) });
  } catch (error) {
    if (error instanceof AcademicYearContextError) return responder({ ok: false, code: error.code, error: "Não foi possível abrir este ano lectivo." }, error.status);
    console.error("Erro ao ler as propinas do mês:", error);
    return responder({ ok: false, error: "Não foi possível carregar as propinas." }, 500);
  }
}
