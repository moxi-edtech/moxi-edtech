import { NextResponse } from "next/server";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_RELATORIOS_FINANCEIROS_ROLE_GROUP } from "@/lib/roles";
import { resolveAnoLetivoScope } from "@/lib/financeiro/resolveAnoLetivoScope";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import type { Database } from "~types/supabase";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const anoLetivoId =
      searchParams.get("ano_letivo_id") ||
      searchParams.get("session_id") ||
      searchParams.get("sessionId") ||
      null;
    const ano = searchParams.get("ano");
    const escolaIdParam = searchParams.get("escolaId");

    const supabase = await supabaseServerTyped<Database>();
    const { data: userRes } = await supabase.auth.getUser();
    if (!userRes?.user) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    const metaEscolaId = (userRes?.user?.app_metadata as { escola_id?: string | null } | null)?.escola_id ?? null;
    const escolaId = await resolveEscolaIdForUser(
      supabase,
      userRes.user.id,
      escolaIdParam,
      metaEscolaId ? String(metaEscolaId) : null
    );

    if (!escolaId) {
      return NextResponse.json({ ok: false, error: "Perfil sem escola vinculada" }, { status: 400 });
    }

    const { error: roleError } = await requireRoleInSchool({
      supabase: supabase as any,
      escolaId,
      roles: [...K12_RELATORIOS_FINANCEIROS_ROLE_GROUP],
    });
    if (roleError) return roleError;

    const anoScope = await resolveAnoLetivoScope(supabase, escolaId, {
      anoLetivoId,
      ano: ano ? parseInt(ano, 10) : null,
    });

    // O KLASSE ainda não tem registo de despesas. Os débitos de financeiro_ledger são
    // dívida de alunos e não podem ser apresentados como gastos da escola.
    return NextResponse.json({
      ok: true,
      anoLetivo: anoScope?.ano ?? null,
      anoLetivoId: anoScope?.id ?? null,
      periodo: {
        inicio: anoScope?.dataInicio ?? null,
        fim: anoScope?.dataFim ?? null,
      },
      disponivel: false,
      items: [],
      totalGeral: null,
      count: 0,
    });
  } catch (err: unknown) {
    console.error("Error fetching expenses:", err);
    return NextResponse.json({ ok: false, error: "Erro ao carregar despesas" }, { status: 500 });
  }
}
