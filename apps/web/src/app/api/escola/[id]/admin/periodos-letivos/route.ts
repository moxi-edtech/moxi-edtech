import { NextRequest, NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import type { Database } from "~types/supabase";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { K12_ADMIN_SECRETARIA_ROLE_GROUP } from "@/lib/roles";
import { authorizePedagogicalOperation } from "@/lib/escola/disciplinas";
import { AcademicYearContextError, resolveAcademicYearContext } from "@/lib/academic-year/context";
import { CanonicalPeriodReadError, verifyCanonicalPeriodsRead } from "@/lib/academico/verify-canonical-periods-read";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: escolaId } = await context.params;
  try {
    const supabase = await supabaseServerTyped<Database>();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const userEscolaId = await resolveEscolaIdForUser(supabase, user.id, escolaId);
    // Permission is enforced by resolver for both UUID and slug inputs.
    if (!userEscolaId) {
      return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    }

    const { data: hasRole, error: roleError } = await supabase.rpc('user_has_role_in_school', {
      p_escola_id: userEscolaId,
      p_roles: [...K12_ADMIN_SECRETARIA_ROLE_GROUP, 'diretor'],
    });
    if (roleError) {
      return NextResponse.json({ ok: false, error: "Erro ao verificar permissões" }, { status: 500 });
    }
    if (!hasRole) {
      // Calendar settings share this GET with legacy staff. Permit only the
      // exact pedagogical profile with the calendar read capability.
      const calendar = await authorizePedagogicalOperation(
        supabase, userEscolaId, user.id, "calendar.read", [],
      );
      if (!calendar.pedagogical || !calendar.allowed) {
        return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
      }
    }

    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: new URL(req.url).searchParams.get("ano_letivo_id"),
      requestedEscolaId: userEscolaId,
      operation: "READ",
    });

    let anoLetivoQuery = supabase
      .from('anos_letivos')
      .select('id, ano, data_inicio, data_fim, ativo')
      .eq('escola_id', userEscolaId);

    anoLetivoQuery = anoLetivoQuery.eq('id', academicContext.anoLetivoId);

    anoLetivoQuery = applyKf2ListInvariants(anoLetivoQuery, {
      defaultLimit: 1,
      order: [{ column: 'created_at', ascending: false }],
    })

    const { data: anoLetivo } = await anoLetivoQuery.maybeSingle();

    if (!anoLetivo) {
      return NextResponse.json({ ok: false, error: "Ano letivo ativo não encontrado" }, { status: 400 });
    }

    let periodosQuery = supabase
      .from('periodos_letivos')
      .select('id, ano_letivo_id, tipo, numero, data_inicio, data_fim, trava_notas_em, peso, updated_at, offering_id, source_template_id, source_item_id, source_version')
      .eq('escola_id', userEscolaId)
      .eq('ano_letivo_id', anoLetivo.id)

    periodosQuery = applyKf2ListInvariants(periodosQuery, {
      defaultLimit: 50,
      order: [{ column: 'numero', ascending: true }],
    })

    const { data: periodos, error } = await periodosQuery

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    await verifyCanonicalPeriodsRead(supabase, {
      escolaId: userEscolaId, anoLetivoId: academicContext.anoLetivoId,
      yearBase: Number(academicContext.anoLetivoLabel.split("/")[0]),
      periods: periodos ?? [],
    });

    return NextResponse.json({
      ok: true, context: academicContext, ano_letivo: anoLetivo,
      periodos: (periodos ?? []).map(
        ({ id, ano_letivo_id, tipo, numero, data_inicio, data_fim, trava_notas_em, peso, updated_at, offering_id }) =>
          ({ id, ano_letivo_id, tipo, numero, data_inicio, data_fim, trava_notas_em, peso, updated_at, offering_id })
      ),
    });
  } catch (e: unknown) {
    if (e instanceof CanonicalPeriodReadError) {
      return NextResponse.json({ ok: false, code: e.code, error: e.message }, { status: e.status });
    }
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: e.code, message: e.message }, { status: e.status });
    }
    const msg = e instanceof Error ? e.message : "Erro inesperado";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
