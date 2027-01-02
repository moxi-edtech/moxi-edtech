// apps/web/src/app/api/financeiro/alunos/route.ts
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { applyKf2ListInvariants } from '@/lib/kf2';
import { requireRoleInSchool } from '@/lib/authz';
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from '@/lib/roles';
import { resolveAcademicYearContext } from '@/lib/academic-year/context';
import { todayInLuanda } from '@/lib/financeiro/mensalidade-vencida';
import { propinasPorAluno, situacaoDoAluno } from '@/lib/financeiro/propinas-aluno-mes';

export const dynamic = 'force-dynamic';

const ACTIVE_MATRICULA_STATUSES = new Set(['ativa', 'ativo']);
const HISTORICAL_MATRICULA_STATUSES = new Set([
  'ativa',
  'ativo',
  'concluida',
  'concluido',
  'encerrada',
  'encerrado',
  'finalizada',
  'finalizado',
  'transferida',
  'transferido',
]);
// A base devolve no máximo 1000 linhas por leitura: 60 alunos com um ano inteiro cabem sempre.
const MENSALIDADES_BATCH_SIZE = 60;
const ALUNOS_POR_LEITURA = 1000;

const chunk = <T,>(items: T[], size: number): T[][] => {
  if (size <= 0) return [items];
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }
  return batches;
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
    const acesso = await requireRoleInSchool({ supabase, escolaId, roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP], productContext: 'k12' });
    if (acesso.error) return acesso.error;
    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: searchParams.get('ano_letivo_id'),
      requestedEscolaId: escolaId,
      operation: 'READ',
    });
    const academicYear = Number(academicContext.anoLetivoLabel.slice(0, 4));
    const turmaId = searchParams.get('turmaId');

    // A base devolve no máximo 1000 linhas por leitura: lê até ao fim, para nenhum aluno ficar de fora.
    const alunos: any[] = [];
    for (let fim = false; !fim;) {
      const { data, error } = await applyKf2ListInvariants(
        supabase
          .from('alunos')
          .select(`
            id,
            nome,
            numero_processo,
            bi_numero,
            telefone_responsavel,
            matriculas(
              id,
              status,
              turma_id,
              session_id,
              ano_letivo,
              turma:turmas(nome)
            )
          `)
          .eq('escola_id', escolaId),
        {
          limit: ALUNOS_POR_LEITURA,
          offset: alunos.length,
          maxLimit: ALUNOS_POR_LEITURA,
          order: [{ column: 'nome', ascending: true }],
          tieBreakerColumn: 'id',
        },
      );
      if (error) {
        console.error('Erro ao buscar alunos para financeiro:', error);
        throw error;
      }
      alunos.push(...(data ?? []));
      fim = (data?.length ?? 0) < ALUNOS_POR_LEITURA;
    }

    const alunosComTurma = alunos
      .map((aluno: any) => {
        const matriculas = (Array.isArray(aluno.matriculas) ? aluno.matriculas : [])
          .filter((matricula: any) => matricula.session_id === academicContext.anoLetivoId || Number(matricula.ano_letivo) === academicYear)
          .filter((matricula: any) => HISTORICAL_MATRICULA_STATUSES.has(String(matricula?.status ?? '').toLowerCase()));
        const matriculaAtiva =
          matriculas.find((matricula: any) => ACTIVE_MATRICULA_STATUSES.has(String(matricula?.status ?? '').toLowerCase())) ??
          matriculas[0];

        return {
          id: aluno.id,
          nome: aluno.nome,
          numeroEstudante: aluno.numero_processo ?? null,
          bi: aluno.bi_numero,
          telefone: aluno.telefone_responsavel,
          turmaId: matriculaAtiva?.turma_id ?? null,
          turmaNome: matriculaAtiva?.turma?.nome ?? null,
          matriculaId: matriculaAtiva?.id ?? null,
        };
      })
      .filter((aluno: any) => aluno.turmaId)
      .filter((aluno: any) => !turmaId || turmaId === 'todas' || aluno.turmaId === turmaId);

    const matriculaIds = alunosComTurma.map((aluno: any) => aluno.matriculaId).filter(Boolean);
    const leituras = await Promise.all(chunk(matriculaIds, MENSALIDADES_BATCH_SIZE).map((lote) =>
      supabase
        .from('mensalidades')
        .select('aluno_id, valor, valor_previsto, valor_pago_total, status, data_vencimento, mes_referencia, ano_referencia')
        .eq('escola_id', escolaId)
        .in('matricula_id', lote)
        .eq('antes_do_inicio', false)
        .eq('ano_letivo', String(academicYear))
        .order('id', { ascending: true })
        .limit(1000)
    ));
    const falha = leituras.find((leitura) => leitura.error)?.error;
    if (falha) {
      console.error('Erro ao resumir mensalidades por aluno:', falha);
      throw falha;
    }
    const propinas = propinasPorAluno(leituras.flatMap((leitura) => leitura.data ?? []), todayInLuanda());

    const formattedData = alunosComTurma.map((aluno: any) => {
      const financeiro = propinas.get(aluno.id);
      return {
        ...aluno,
        situacao: situacaoDoAluno(financeiro),
        valorEmDivida: financeiro?.emAtraso ?? 0,
        meses: financeiro?.meses ?? [],
      };
    });

    return NextResponse.json(formattedData);
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
