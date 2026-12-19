import { NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { authorizeTurmasManage } from '@/lib/escola/disciplinas';
import { supabaseServerTyped } from '@/lib/supabaseServer';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { requireFeature } from '@/lib/plan/requireFeature';
import { HttpError } from '@/lib/errors';
import { ACTIVE_MATRICULA_STATUSES } from '@/lib/matriculas/status';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return new NextResponse('Não autenticado', { status: 401, headers: NO_STORE });
    }

    const { id: turmaId } = await params;
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id);
    if (!escolaId) return new NextResponse('Escola não encontrada', { status: 403, headers: NO_STORE });
    const authz = await authorizeTurmasManage(supabase as any, escolaId, user.id);
    if (!authz.allowed) {
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403, headers: NO_STORE });
    }

    try {
      await requireFeature('doc_qr_code');
    } catch (err) {
      if (err instanceof HttpError) {
        return NextResponse.json({ ok: false, error: err.message, code: err.code }, { status: err.status, headers: NO_STORE });
      }
      throw err;
    }

    const { data: turmaData, error: turmaError } = await supabase
      .from('turmas')
      .select('id, nome')
      .eq('id', turmaId)
      .eq('escola_id', escolaId)
      .maybeSingle();

    if (turmaError) {
      return new NextResponse('Não foi possível consultar a turma.', { status: 503, headers: NO_STORE });
    }
    if (!turmaData) {
      return new NextResponse('Turma não encontrada', { status: 404, headers: NO_STORE });
    }

    const matriculasData: any[] = [];
    let expectedMatriculas: number | null = null;
    for (let from = 0; ; from += 500) {
      const { data, error: matriculasError, count } = await supabase
        .from('matriculas')
        .select('id, alunos ( id, nome )', { count: 'exact' })
        .eq('turma_id', turmaId)
        .eq('escola_id', escolaId)
        .in('status', ACTIVE_MATRICULA_STATUSES)
        .order('id', { ascending: true })
        .range(from, from + 499);
      if (matriculasError || !data || count === null) {
        return new NextResponse('Não foi possível consultar os alunos.', { status: 503, headers: NO_STORE });
      }
      if (expectedMatriculas === null) expectedMatriculas = count;
      matriculasData.push(...data);
      if (matriculasData.length >= (expectedMatriculas as number)) break;
      if (data.length === 0) return new NextResponse('Não foi possível consultar todos os alunos.', { status: 503, headers: NO_STORE });
    }
    if (matriculasData.length !== expectedMatriculas) {
      return new NextResponse('Não foi possível consultar todos os alunos.', { status: 503, headers: NO_STORE });
    }

    const alunos = (matriculasData || []).map((m: any) => m.alunos).filter(Boolean);

    const { data: disciplinasRows, error: disciplinasError } = await supabase
      .from('turma_disciplinas')
      .select('curso_matriz:curso_matriz_id(disciplina:disciplinas_catalogo!curso_matriz_disciplina_id_fkey(id, nome, sigla))')
      .eq('turma_id', turmaId)
      .eq('escola_id', escolaId);

    if (disciplinasError) {
      return new NextResponse('Não foi possível consultar as disciplinas.', { status: 503, headers: NO_STORE });
    }
    const disciplinaMap = new Map<string, { id: string; nome: string; sigla: string | null }>();
    (disciplinasRows || []).forEach((row: any) => {
      const disciplina = row?.curso_matriz?.disciplina;
      if (disciplina?.id && !disciplinaMap.has(disciplina.id)) {
        disciplinaMap.set(disciplina.id, disciplina);
      }
    });
    const disciplinas = Array.from(disciplinaMap.values());

    const header = ['ID Aluno', 'Nome', 'T1', 'T2', 'T3'];
    const body = alunos.map((aluno: any) => ({
      'ID Aluno': aluno.id,
      Nome: aluno.nome,
      T1: '',
      T2: '',
      T3: '',
    }));

    const wb = XLSX.utils.book_new();
    if (disciplinas.length === 0) {
      const ws = XLSX.utils.json_to_sheet(body, { header });
      XLSX.utils.book_append_sheet(wb, ws, 'Mini-Pauta');
    } else {
      disciplinas.forEach((disciplina) => {
        const ws = XLSX.utils.json_to_sheet(body, { header });
        const nameBase = disciplina.sigla || disciplina.nome || 'Disciplina';
        const sheetName = nameBase.substring(0, 31);
        XLSX.utils.book_append_sheet(wb, ws, sheetName);
      });
    }

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const fileName = `Mini_Pautas_${turmaData.nome.replace(/\s+/g, '_')}.xlsx`;

    return new NextResponse(buf, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        ...NO_STORE,
      },
    });
  } catch {
    return new NextResponse('Não foi possível gerar as mini-pautas.', { status: 503, headers: NO_STORE });
  }
}
