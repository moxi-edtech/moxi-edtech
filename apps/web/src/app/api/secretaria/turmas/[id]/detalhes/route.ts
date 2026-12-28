import { NextResponse } from 'next/server';
import { supabaseServerTyped } from '@/lib/supabaseServer';
import { authorizeTurmasManage } from "@/lib/escola/disciplinas";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { ACTIVE_MATRICULA_STATUSES } from "@/lib/matriculas/status";
import { canConfirmarDesistencia } from "@/lib/matriculas/desistencia-permissions";
import type { Database } from "~types/supabase";

export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<Database>();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 });
    }

    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id);
    if (!escolaId) {
      return NextResponse.json({ ok: false, error: 'Usuário não vinculado a nenhuma escola' }, { status: 403 });
    }

    const authz = await authorizeTurmasManage(supabase as any, escolaId, user.id);
    if (!authz.allowed) {
      return NextResponse.json({ ok: false, error: authz.reason || 'Sem permissão' }, { status: 403 });
    }

    // A permissão vem de escola_users, não do endereço /operacoes ou /admin.
    const { data: member, error: memberError } = await supabase
      .from('escola_users')
      .select('papel')
      .eq('escola_id', escolaId)
      .eq('user_id', user.id)
      .maybeSingle();
    const canManageDesistencia = !memberError && canConfirmarDesistencia(member?.papel);

    const disciplinaClient = supabase;

    const { id: turmaId } = await params;
    const canReorderRollPromise=(supabase as any).rpc('turma_reordenar_chamada_v1',{
      p_escola_id:escolaId,p_turma_id:turmaId,p_mode:'check',p_revision:null,
    });
    console.log('Fetching turma ID:', turmaId);

    // 1. Query principal da turma - simplificada primeiro
    const { data: turmaResult, error: turmaError } = await supabase
      .from('turmas')
      .select(`
        id,
        nome,
        turma_codigo,
        ano_letivo,
        session_id,
        turno,
        sala,
        capacidade_maxima,
        diretor_turma_id,
        escola_id,
        classes ( id, nome ),
        cursos ( id, nome, tipo )
      `)
      .eq('id', turmaId)
      .eq('escola_id', escolaId)
      .single();

    if (turmaError || !turmaResult) {
      console.error('Error fetching turma:', turmaError);
      return NextResponse.json({ ok: false, error: 'Turma não encontrada' }, { status: 404 });
    }

    if (!turmaResult.session_id) {
      return NextResponse.json({
        ok: false, code: "TURMA_SEM_ANO_LETIVO",
        error: "A turma não tem ano letivo associado. Regularize a configuração académica.",
      }, { status: 409 });
    }

    // 2. Ocupação real. A vw_turmas_para_matricula lê uma MATERIALIZED VIEW,
    // que não é atualizada imediatamente após uma desistência. Não usá-la como
    // fonte de contagem operacional; consultar diretamente matrículas atuais.
    const { count: ocupacao, error: ocupacaoError } = await supabase
      .from('matriculas')
      .select('id', { count: 'exact', head: true })
      .eq('escola_id', escolaId)
      .eq('turma_id', turmaId)
      .eq('session_id', turmaResult.session_id)
      .in('status', [...ACTIVE_MATRICULA_STATUSES, 'desistente']);

    if (ocupacaoError) {
      console.error('Error fetching ocupacao:', ocupacaoError);
      return NextResponse.json({ ok: false, error: 'Erro ao buscar ocupação' }, { status: 500 });
    }

    // 3. Buscar diretor separadamente para evitar problemas de relacionamento
    let diretor: { id: string; nome: string; email: string } | null = null;
    if (turmaResult.diretor_turma_id) {
      const { data: diretorData, error: diretorError } = await supabase
        .from('professores')
        .select('id, profile_id')
        .eq('id', turmaResult.diretor_turma_id)
        .eq('escola_id', escolaId)
        .single();

      if (!diretorError && diretorData) {
        const { data: perfil } = await supabase
          .from('profiles')
          .select('nome, email')
          .eq('user_id', diretorData.profile_id)
          .maybeSingle();
        diretor = {
          id: diretorData.id,
          nome: perfil?.nome || 'Diretor sem nome',
          email: perfil?.email || '',
        };
      }
    }

    // 4. Buscar alunos - usando numero_chamada que existe
    let alunosQuery = supabase
      .from('matriculas')
      .select(`
        id,
        numero_chamada,
        numero_matricula,
        status,
        ativo,
        alunos!inner (
          id,
          nome,
          bi_numero,
          status,
          profile_id,
          profiles!alunos_profile_id_fkey ( avatar_url )
        )
      `)
      .eq('turma_id', turmaId)
      .eq('escola_id', escolaId)
      .eq('session_id', turmaResult.session_id)
      .eq('ativo', true)
      .in('status', ACTIVE_MATRICULA_STATUSES)
      .order('numero_chamada', { ascending: true });

    alunosQuery = applyKf2ListInvariants(alunosQuery, { defaultLimit: 200, maxLimit: 200 });

    const { data: alunosData, error: alunosError } = await alunosQuery;

    if (alunosError) {
      console.error('Error fetching students:', alunosError);
      // Continuar mesmo com erro nos alunos, retornar array vazio
    }

    const matriculaIds = (alunosData || []).map((row: any) => row.id).filter(Boolean);
    const mensalidadesMap = new Map<string, number>();

    if (matriculaIds.length > 0) {
      const { data: mensalidades, error: mensalidadesError } = await supabase
        .from('mensalidades')
        .select('matricula_id, status, valor_previsto, valor, valor_pago_total')
        .eq('escola_id', escolaId)
        .in('matricula_id', matriculaIds);

      if (mensalidadesError) {
        console.error('Error fetching mensalidades for turma details:', mensalidadesError);
      } else {
        for (const row of mensalidades || []) {
          const status = String((row as any).status || '').toLowerCase();
          if (['pago', 'isento', 'cancelado', 'cancelada'].includes(status)) continue;

          const valorPrevisto = Number((row as any).valor_previsto ?? (row as any).valor ?? 0);
          const valorPago = Number((row as any).valor_pago_total ?? 0);
          const saldo = Math.max(valorPrevisto - valorPago, 0);
          if (!Number.isFinite(saldo) || saldo <= 0) continue;

          const matriculaId = String((row as any).matricula_id ?? '');
          if (!matriculaId) continue;
          mensalidadesMap.set(matriculaId, (mensalidadesMap.get(matriculaId) ?? 0) + saldo);
        }
      }
    }

    // 5. Buscar disciplinas e professores separadamente
    let disciplinasData: any[] | null = null;
    let disciplinasError: Error | null = null;
    try {
      const { data: pedagogicoRows, error: pedagogicoError } = await supabase
        .rpc('get_turma_disciplinas_pedagogico', {
          p_escola_id: escolaId,
          p_turma_id: turmaId,
        });

      if (!pedagogicoError && Array.isArray(pedagogicoRows) && pedagogicoRows.length > 0) {
        disciplinasData = pedagogicoRows.map((row: any) => ({
          id: row.disciplina_id ?? row.id,
          turma_id: row.turma_id,
          turma_disciplina_id: row.id,
          disciplina: { id: row.disciplina_id, nome: row.disciplina_nome },
          professores: row.professor_nome
            ? { profiles: { nome: row.professor_nome, email: row.professor_email } }
            : null,
          periodos_ativos: row.periodos_ativos ?? null,
        }));
      } else {
        let disciplinasQuery = disciplinaClient
          .from('turma_disciplinas_professores')
          .select(`
            id,
            turma_id,
            professor_id,
            disciplina_id,
            syllabus_id,
            professores (
              id,
              apelido,
              profile_id,
              profiles!professores_profile_id_fkey ( nome, email )
            ),
            syllabi ( id, nome )
          `)
          .eq('turma_id', turmaId)
          .eq('escola_id', escolaId)
          .order('created_at', { ascending: false });

        disciplinasQuery = applyKf2ListInvariants(disciplinasQuery, { defaultLimit: 50 });

        const { data, error } = await disciplinasQuery;
        disciplinasData = data ?? [];
        disciplinasError = error ? new Error(error.message) : null;
      }
    } catch (e) {
      disciplinasError = e instanceof Error ? e : new Error('Erro ao buscar disciplinas');
    }

    if (disciplinasError) {
      console.error('Error fetching disciplines:', disciplinasError);
      disciplinasData = disciplinasData ?? [];
    }

    const { data: periodosRows } = await disciplinaClient
      .from('turma_disciplinas')
      .select('id, curso_matriz_id, carga_horaria_semanal, periodos_ativos, curso_matriz(disciplina_id)')
      .eq('escola_id', escolaId)
      .eq('turma_id', turmaId);

    const periodosByDisciplinaId = new Map<string, number[] | null>();
    const metaByTurmaDisciplinaId = new Map<string, { curso_matriz_id: string | null; carga_horaria_semanal: number | null }>();
    const metaByDisciplinaId = new Map<string, { curso_matriz_id: string | null; carga_horaria_semanal: number | null }>();
    for (const row of periodosRows || []) {
      const disciplinaId = (row as any)?.curso_matriz?.disciplina_id as string | undefined;
      const turmaDisciplinaId = String((row as any)?.id ?? '');
      const cursoMatrizId = ((row as any)?.curso_matriz_id as string | null) ?? null;
      const cargaHorariaSemanalRaw = Number((row as any)?.carga_horaria_semanal ?? 0);
      const cargaHorariaSemanal = Number.isFinite(cargaHorariaSemanalRaw) ? cargaHorariaSemanalRaw : null;
      if (turmaDisciplinaId) {
        metaByTurmaDisciplinaId.set(turmaDisciplinaId, {
          curso_matriz_id: cursoMatrizId,
          carga_horaria_semanal: cargaHorariaSemanal,
        });
      }
      if (disciplinaId) {
        periodosByDisciplinaId.set(disciplinaId, (row as any).periodos_ativos ?? null);
        metaByDisciplinaId.set(disciplinaId, {
          curso_matriz_id: cursoMatrizId,
          carga_horaria_semanal: cargaHorariaSemanal,
        });
      }
    }

    const disciplinaIdsForQuadro = Array.from(
      new Set(
        (periodosRows || [])
          .map((row: any) => row?.curso_matriz?.disciplina_id)
          .filter(Boolean)
      )
    ) as string[];
    const quadroCountByDisciplinaId = new Map<string, number>();

    if (disciplinaIdsForQuadro.length > 0) {
      const { data: quadroRows, error: quadroError } = await supabase
        .from('quadro_horarios')
        .select('disciplina_id')
        .eq('escola_id', escolaId)
        .eq('turma_id', turmaId)
        .in('disciplina_id', disciplinaIdsForQuadro);

      if (quadroError) {
        console.error('Error fetching quadro_horarios status:', quadroError);
      } else {
        for (const row of quadroRows || []) {
          const disciplinaId = String((row as any)?.disciplina_id ?? '');
          if (!disciplinaId) continue;
          quadroCountByDisciplinaId.set(disciplinaId, (quadroCountByDisciplinaId.get(disciplinaId) ?? 0) + 1);
        }
      }
    }

    if (!disciplinasData || disciplinasData.length === 0) {
      let fallbackQuery = disciplinaClient
        .from('turma_disciplinas')
        .select(`
          id,
          turma_id,
          curso_matriz_id,
          periodos_ativos,
          curso_matriz (
            id,
            disciplina_id,
            disciplinas_catalogo!curso_matriz_disciplina_id_fkey( id, nome )
          )
        `)
        .eq('turma_id', turmaId)
        .eq('escola_id', escolaId)
        .order('created_at', { ascending: false });

      fallbackQuery = applyKf2ListInvariants(fallbackQuery, { defaultLimit: 50 });

      const { data: fallbackRows, error: fallbackError } = await fallbackQuery;
      if (fallbackError) {
        console.error('Error fetching turma_disciplinas fallback:', fallbackError);
      }

      disciplinasData = (fallbackRows || []).map((row: any) => ({
        id: row.curso_matriz?.disciplinas_catalogo?.id || row.curso_matriz?.disciplina_id || row.curso_matriz_id,
        turma_id: turmaId,
        turma_disciplina_id: row.id,
        disciplina: row.curso_matriz?.disciplinas_catalogo || null,
        professores: null,
        periodos_ativos: row.periodos_ativos ?? null,
      }));
    }

    if (!disciplinasData || disciplinasData.length === 0) {
      let matrizQuery = disciplinaClient
        .from('curso_matriz')
        .select('id, disciplina_id, periodos_ativos, disciplinas_catalogo!curso_matriz_disciplina_id_fkey( id, nome )')
        .eq('escola_id', escolaId)
        .eq('classe_id', turmaResult.classes?.id || '')
        .order('ordem', { ascending: true });

      if (turmaResult.cursos?.id) {
        matrizQuery = matrizQuery.eq('curso_id', turmaResult.cursos.id);
      }

      matrizQuery = applyKf2ListInvariants(matrizQuery, { defaultLimit: 50 });

      const { data: matrizRows, error: matrizError } = await matrizQuery;
      if (matrizError) {
        console.error('Error fetching curso_matriz fallback:', matrizError);
      }

      disciplinasData = (matrizRows || []).map((row: any) => ({
        id: row.disciplinas_catalogo?.id || row.disciplina_id || row.id,
        turma_id: turmaId,
        turma_disciplina_id: null,
        disciplina: row.disciplinas_catalogo || null,
        professores: null,
        periodos_ativos: row.periodos_ativos ?? null,
      }));
    }

    const alunos = (alunosData || []).map((m, index) => {
      const saldoPendente = mensalidadesMap.get(m.id) ?? 0;
      return {
        matricula_id: m.id,
        numero: m.numero_chamada ?? index + 1,
        aluno_id: m.alunos?.id || '',
        nome: m.alunos?.nome || 'Nome Desconhecido',
        bi: m.alunos?.bi_numero || 'N/A',
        foto: m.alunos?.profiles?.avatar_url || undefined,
        numero_matricula: m.numero_matricula,
        status_matricula: m.status || m.alunos?.status || 'desconhecido',
        status_financeiro: saldoPendente > 0 ? 'atraso' : 'em_dia',
        saldo_pendente: saldoPendente,
      };
    }).sort((a, b) => {
      const numeroA = Number.isFinite(Number(a.numero)) ? Number(a.numero) : Number.MAX_SAFE_INTEGER;
      const numeroB = Number.isFinite(Number(b.numero)) ? Number(b.numero) : Number.MAX_SAFE_INTEGER;

      if (numeroA !== numeroB) return numeroA - numeroB;

      return String(a.nome || '').localeCompare(String(b.nome || ''), 'pt', { sensitivity: 'base' });
    });

    // O aluno permanece no histórico da turma, mas não ocupa vaga.
    const alunosAtivos = alunos.filter((m) => m.status_matricula !== 'desistente');
    const alunosDesistentes = alunos.filter((m) => m.status_matricula === 'desistente');
    const ocupacaoFinal = ocupacao ?? 0;

    // 6. Montar resposta final
    const turma = {
      id: turmaResult.id,
      escola_id: turmaResult.escola_id,
      nome: turmaResult.nome,
      turma_codigo: turmaResult.turma_codigo,
      classe_id: turmaResult.classes?.id || '',
      classe_nome: turmaResult.classes?.nome || 'Não Definida',
      ano_letivo: turmaResult.ano_letivo,
      turno: turmaResult.turno,
      sala: turmaResult.sala || '',
      capacidade: turmaResult.capacidade_maxima,
      ocupacao: ocupacaoFinal ?? 0,
      diretor: diretor,
      curso_nome: turmaResult.cursos?.nome || null,
      curso_tipo: turmaResult.cursos?.tipo || null,
    };

    const disciplinas = (disciplinasData || []).map(td => {
      const turmaDisciplinaId = td.turma_disciplina_id || td.id || null;
      const disciplinaId = td.disciplina?.id || td.disciplina_id || null;
      const turmaMeta = turmaDisciplinaId ? metaByTurmaDisciplinaId.get(String(turmaDisciplinaId)) : null;
      const disciplinaMeta = disciplinaId ? metaByDisciplinaId.get(String(disciplinaId)) : null;

      return {
        id: td.syllabi?.id || td.disciplina?.id || td.disciplina_id || '',
        turma_disciplina_id: turmaDisciplinaId,
        curso_matriz_id: turmaMeta?.curso_matriz_id ?? disciplinaMeta?.curso_matriz_id ?? null,
        disciplina_id: disciplinaId,
        nome: td.syllabi?.nome || td.disciplina?.nome || 'Disciplina Desconhecida',
        sigla: '',
        professor: td.professores?.profiles?.nome || td.professores?.apelido || null,
        carga_horaria_semanal: turmaMeta?.carga_horaria_semanal ?? disciplinaMeta?.carga_horaria_semanal ?? null,
        quadro_slots_count: disciplinaId ? quadroCountByDisciplinaId.get(String(disciplinaId)) ?? 0 : 0,
        periodos_ativos: td.periodos_ativos ?? periodosByDisciplinaId.get(td.disciplina?.id || td.disciplina_id) ?? null,
      };
    });

    const responseData = {
      turma,
      alunos: alunosAtivos,
      desistentes: alunosDesistentes,
      disciplinas,
      canEmitLista: true, // A rota já exigiu authorizeTurmasManage.
      canManageDesistencia,
      canReorderRoll:(await canReorderRollPromise).data?.allowed===true,
      canManageClassDirection: !memberError && ["admin","admin_escola","admin_financeiro","admin_secretaria","admin_secretario","diretor","staff_admin"].includes(String(member?.papel ?? "")),
    };

    console.log('API response prepared for turma:', turmaId);
    return NextResponse.json({ ok: true, data: responseData });

  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('Error in Turma detalhes API:', message);
    console.error('Stack:', e instanceof Error ? e.stack : 'No stack');
    return NextResponse.json({ 
      ok: false, 
      error: message,
      stack: e instanceof Error ? e.stack : undefined 
    }, { status: 500 });
  }
}
