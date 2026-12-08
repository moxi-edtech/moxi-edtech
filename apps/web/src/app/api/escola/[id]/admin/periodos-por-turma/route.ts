import { effectiveGradeDeadline } from "@/lib/academico/grade-period-context";
// @kf2 allow-scan
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { supabaseServerTyped } from '@/lib/supabaseServer';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import type { Database } from '~types/supabase';
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from '@/lib/academic-year/context';
import { CanonicalPeriodReadError, verifyCanonicalPeriodsRead } from '@/lib/academico/verify-canonical-periods-read';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const Query = z.object({
  turma_id: z.string().uuid(),
});

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: requestedEscolaId } = await params;
    const supabase = await supabaseServerTyped<Database>();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const turmaId = searchParams.get('turma_id');
    const parsed = Query.safeParse({ turma_id: turmaId });
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Parâmetros inválidos.' }, { status: 400 });
    }

    const effectiveEscolaId = await resolveEscolaIdForUser(supabase, user.id, requestedEscolaId);
    if (!effectiveEscolaId) {
      return NextResponse.json({ ok: false, error: 'Acesso negado a esta escola.' }, { status: 403 });
    }

    const { data: hasRole, error: rolesError } = await supabase
      .rpc('user_has_role_in_school', {
        p_escola_id: effectiveEscolaId,
        p_roles: ['admin_escola', 'secretaria', 'admin', 'staff_admin', 'admin_financeiro'],
      });

    if (rolesError) {
      console.error('Error fetching user roles:', rolesError);
      return NextResponse.json({ ok: false, error: 'Erro ao verificar permissões.' }, { status: 500 });
    }

    if (!hasRole) {
      return NextResponse.json({ ok: false, error: 'Você não tem permissão para executar esta ação.' }, { status: 403 });
    }

    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: searchParams.get('ano_letivo_id'),
      operation: 'READ',
    });
    await assertAcademicYearEntity(supabase, {
      table: 'turmas', entityId: parsed.data.turma_id,
      escolaId: effectiveEscolaId, anoLetivoId: academicContext.anoLetivoId,
    });

    const { data: turma } = await supabase
      .from('turmas')
      .select('id, ano_letivo, ano_letivo_id')
      .eq('escola_id', effectiveEscolaId)
      .eq('id', parsed.data.turma_id)
      .maybeSingle();

    if (!turma) {
      return NextResponse.json({ ok: false, error: 'Turma não encontrada.' }, { status: 404 });
    }

    const { data: periodos, error: periodosError } = await supabase
      .from('periodos_letivos')
      .select('id, numero, tipo, data_inicio, data_fim, trava_notas_em, peso, offering_id, source_template_id, source_item_id, source_version')
      .eq('escola_id', effectiveEscolaId)
      .eq('ano_letivo_id', academicContext.anoLetivoId)
      .eq('tipo', 'TRIMESTRE')
      .order('numero', { ascending: true })
      .order('id', { ascending: true })
      .limit(12);

    if (periodosError) {
      return NextResponse.json({ ok: false, error: periodosError.message }, { status: 400 });
    }

    await verifyCanonicalPeriodsRead(supabase, {
      escolaId: effectiveEscolaId, anoLetivoId: academicContext.anoLetivoId,
      yearBase: Number(academicContext.anoLetivoLabel.split('/')[0]),
      periods: periodos ?? [],
    });
    return NextResponse.json({
      ok: true, context: academicContext,
      items: (periodos ?? []).map(({ id, numero, tipo, data_inicio, data_fim, trava_notas_em }) =>
        ({ id, numero, tipo, data_inicio, data_fim, trava_notas_em, prazo_efectivo_em:effectiveGradeDeadline({data_fim,trava_notas_em}) })),
    });
  } catch (e: unknown) {
    if (e instanceof CanonicalPeriodReadError) {
      return NextResponse.json({ ok: false, code: e.code, error: e.message }, { status: e.status });
    }
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: e.code, message: e.message }, { status: e.status });
    }
    const message = e instanceof Error ? e.message : 'Erro inesperado';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
