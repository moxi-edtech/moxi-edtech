// apps/web/src/app/api/financeiro/mensalidades/route.ts
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireRoleInSchool } from '@/lib/authz';
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from '@/lib/roles';
import { loadLegacyCompetencies } from '@/lib/financeiro/legacy-competencies';
import { createClient } from '@/lib/supabase/server';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { applyKf2ListInvariants } from '@/lib/kf2';
import { resolveAcademicYearContext } from '@/lib/academic-year/context';

export const dynamic = 'force-dynamic';

const normalizeStatus = (raw?: string | null) => {
  const value = (raw ?? 'pendente').toLowerCase();
  if (value === 'pago' || value === 'paga') return 'paga';
  if (value === 'atrasado' || value === 'atrasada') return 'atrasada';
  if (value === 'cancelado' || value === 'cancelada') return 'cancelada';
  return 'pendente';
};

export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const requestedEscolaId =
      searchParams.get('escola_id') ||
      searchParams.get('escolaId') ||
      null;

    const escolaId = await resolveEscolaIdForUser(supabase, user.id, requestedEscolaId);
    if (!escolaId) {
      return NextResponse.json({ error: 'Escola não identificada' }, { status: 403 });
    }
    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: searchParams.get('ano_letivo_id'),
      requestedEscolaId: escolaId,
      operation: 'READ',
    });
    const academicYear = Number(academicContext.anoLetivoLabel.slice(0, 4));
    const alunoId = searchParams.get('alunoId');
    const turmaId = searchParams.get('turmaId');

    let query = supabase
      .from('mensalidades')
      .select(`
        id,
        aluno_id,
        aluno:alunos(nome),
        matricula:matriculas(turma:turmas(nome)),
        mes_referencia,
        ano_referencia,
        valor,
        data_vencimento,
        status,
        data_pagamento_efetiva,
        metodo_pagamento
      `)
      .eq('escola_id', escolaId);
    query = query.eq('ano_letivo', String(academicYear));

    if (alunoId) {
      query = query.eq('aluno_id', alunoId);
    }
    if (turmaId && turmaId !== 'todas') {
      // Since we can't join directly, we need to filter on the related table
      // This is less efficient, but necessary without the direct FK.
      // A better solution would be to add a 'turma_id' to 'mensalidades' table.
      // For now, let's assume we can filter if needed. The query below will not work directly.
      // We will filter on the client side for now.
    }
    
    query = applyKf2ListInvariants(query, {
      defaultLimit: alunoId ? 500 : 50,
      maxLimit: alunoId ? 1000 : 2000,
      order: [{ column: 'data_vencimento', ascending: false }],
      tieBreakerColumn: 'id',
    });
    
    const { data: mensalidades, error } = await query;

    if (error) {
      console.error('Erro ao buscar mensalidades para financeiro:', error);
      throw error;
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const formattedData = mensalidades.map(m => {
        const dataVencimento = m.data_vencimento ? new Date(m.data_vencimento) : null;
        if (dataVencimento) dataVencimento.setHours(0, 0, 0, 0);
        let status = normalizeStatus(m.status);

        if (dataVencimento && status !== 'paga' && status !== 'cancelada') {
            if (dataVencimento.getTime() > today.getTime()) {
                status = 'pendente';
            } else if (dataVencimento.getTime() < today.getTime()) {
                status = 'atrasada';
            }
        }

        const diasAtraso = status === 'atrasada' && dataVencimento
            ? Math.max(0, Math.floor((today.getTime() - dataVencimento.getTime()) / (1000 * 3600 * 24)))
            : 0;

        return {
            id: m.id,
            alunoId: m.aluno_id,
            alunoNome: m.aluno?.nome,
            turma: m.matricula?.turma?.nome || 'N/A',
            mesReferencia: m.mes_referencia,
            anoReferencia: m.ano_referencia,
            valor: m.valor,
            dataVencimento,
            status,
            diasAtraso: diasAtraso > 0 ? diasAtraso : undefined,
            dataPagamento: m.data_pagamento_efetiva ? new Date(m.data_pagamento_efetiva) : undefined,
            metodoPagamento: m.metodo_pagamento,
        }
    });

    if (alunoId && searchParams.get('include_legacy') === '1') {
      const access = await requireRoleInSchool({ supabase: supabase as any, escolaId, roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP] });
      if (access.error) return access.error;
      const competenciasLegadas = await loadLegacyCompetencies(supabase, { escolaId, alunoId, selectedYear: academicYear });
      return NextResponse.json({ mensalidades: formattedData, competencias_legadas: competenciasLegadas, ano_letivo_id: academicContext.anoLetivoId, ano_activo: academicContext.status === 'ACTIVE' }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    return NextResponse.json(formattedData);
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

const legacyDebtBody = z.object({
  escola_id: z.string().min(1).max(200),
  ano_letivo_id: z.string().uuid(),
  aluno_id: z.string().uuid(),
  competencia: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-01$/),
  valor: z.number().finite().positive().max(999999999.99),
  vencimento: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/),
  justificativa: z.string().trim().min(10).max(1000),
  confirmacao: z.literal(true),
});

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
    const parsed = legacyDebtBody.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Confirme o mês, o valor, o vencimento e o motivo.' }, { status: 400 });
    const input = parsed.data;
    const escolaId = await resolveEscolaIdForUser(supabase, user.id, input.escola_id);
    if (!escolaId) return NextResponse.json({ error: 'Escola não autorizada.' }, { status: 403 });
    const academicContext = await resolveAcademicYearContext(supabase, { userId: user.id, requestedEscolaId: escolaId, requestedAcademicYearId: input.ano_letivo_id, operation: 'WRITE' });
    if (academicContext.escolaId !== escolaId) return NextResponse.json({ error: 'Ano lectivo não autorizado.' }, { status: 403 });
    const { data: enrollment, error: enrollmentError } = await supabase.from('matriculas')
      .select('id').eq('escola_id', escolaId).eq('aluno_id', input.aluno_id)
      .eq('session_id', input.ano_letivo_id).not('import_id','is',null).maybeSingle();
    if (enrollmentError || !enrollment?.id) return NextResponse.json({ error: 'Matrícula importada não encontrada neste ano.' }, { status: 409 });
    const { data, error } = await (supabase as any).rpc('confirmar_divida_legada', {
      p_escola_id: escolaId, p_matricula_id: enrollment.id,
      p_competencia: input.competencia, p_valor: input.valor,
      p_vencimento: input.vencimento, p_justificativa: input.justificativa, p_confirmacao: input.confirmacao,
    });
    if (error) {
      if (error.code === '42501') return NextResponse.json({ error: 'Sem permissão para confirmar dívidas anteriores.' }, { status: 403 });
      if (error.message === 'LEGACY_COMPETENCE_ALREADY_REGISTERED') return NextResponse.json({ error: 'Este mês já possui um registo. Reveja o extrato.' }, { status: 409 });
      if (error.message === 'LEGACY_DEBT_FINANCIAL_REVIEW_REQUIRED') return NextResponse.json({ error: 'O valor diverge das regras de bolsa ou calendário. Reveja a configuração antes de confirmar.' }, { status: 409 });
      if (error.message === 'LEGACY_DUE_DATE_MUST_NOT_BE_RETROACTIVE') return NextResponse.json({ error: 'Indique um vencimento a partir de hoje.' }, { status: 400 });
      if (['22023','23514','23505'].includes(error.code)) return NextResponse.json({ error: 'Não foi possível confirmar esta competência. Reveja os dados e o ano lectivo.' }, { status: 409 });
      console.error('[financeiro/legado] RPC failed', { code: error.code });
      return NextResponse.json({ error: 'Não foi possível confirmar a dívida anterior.' }, { status: 500 });
    }
    if (data?.ok !== true) return NextResponse.json({ error: 'Não foi possível confirmar a dívida anterior.' }, { status: 409 });
    return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Não foi possível confirmar a dívida anterior.' }, { status: 500 });
  }
}
