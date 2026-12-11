import { NextRequest, NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { observeCurriculumStatusGuard } from "@/lib/institutional-access/identity-shadow.server";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: escolaId } = await context.params;
  try {
    const supabase = await createRouteClient();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const userEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, escolaId);
    if (!userEscolaId) {
      return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    }

    const { data: hasRole, error: roleError } = await supabase.rpc('user_has_role_in_school', {
      p_escola_id: userEscolaId,
      p_roles: ['admin_escola', 'secretaria', 'admin', 'staff_admin', 'admin_financeiro'],
    });
    if (roleError) {
      return NextResponse.json({ ok: false, error: "Erro ao verificar permissões" }, { status: 500 });
    }
    // Compare the actual legacy guard, without granting or denying access.
    // The observer is disabled unless explicitly enabled for homologation.
    if (typeof hasRole === "boolean") {
      await observeCurriculumStatusGuard(supabase, user.id, userEscolaId, hasRole);
    }
    if (!hasRole) {
      return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    }

    let anoLetivoQuery = (supabase as any)
      .from('anos_letivos')
      .select('id, ano')
      .eq('escola_id', userEscolaId)
      .eq('ativo', true)

    anoLetivoQuery = applyKf2ListInvariants(anoLetivoQuery, { defaultLimit: 1, order: [{ column: 'created_at', ascending: false }] })

    const { data: anoLetivo } = await anoLetivoQuery.maybeSingle();

    if (!anoLetivo) {
      return NextResponse.json({ ok: false, error: "Ano letivo ativo não encontrado" }, { status: 400 });
    }

    let curriculosQuery = (supabase as any)
      .from('curso_curriculos')
      .select('id, curso_id, classe_id, status, version, ano_letivo_id')
      .eq('escola_id', userEscolaId)
      .eq('ano_letivo_id', anoLetivo.id)

    curriculosQuery = applyKf2ListInvariants(curriculosQuery, {
      defaultLimit: 50,
      order: [{ column: 'version', ascending: false }],
    })

    const { data: curriculos, error } = await curriculosQuery;

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    const byCursoClasse = new Map<string, any>();
    (curriculos ?? []).forEach((row: any) => {
      const key = `${row.curso_id}:${row.classe_id ?? 'none'}`;
      if (!byCursoClasse.has(key)) {
        byCursoClasse.set(key, row);
      }
    });

    return NextResponse.json({
      ok: true,
      ano_letivo: anoLetivo,
      curriculos: Array.from(byCursoClasse.values()),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro inesperado";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
