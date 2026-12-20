import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authorizeEscolaAction } from '@/lib/escola/disciplinas'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { recordAuditServer } from '@/lib/audit'
import { tryCanonicalFetch } from '@/lib/api/proxyCanonical'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { ACTIVE_MATRICULA_STATUSES } from '@/lib/matriculas/status'

const Body = z.object({
  promocoes: z.array(z.object({ origem_turma_id: z.string().uuid(), destino_turma_id: z.string().uuid() })).optional(),
  concluir_turmas: z.array(z.object({ origem_turma_id: z.string().uuid() })).optional(),
  gerar_mensalidades: z.boolean().optional(),
  gerar_todas: z.boolean().optional(),
})

// POST /api/secretaria/rematricula/confirmar
// Cria novas matrículas para turmas de destino e atualiza status das antigas.
export async function POST(req: Request) {
  try {
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const json = await req.json().catch(() => ({}))
    const parsed = Body.safeParse(json)
    if (!parsed.success) return NextResponse.json({ ok: false, error: parsed.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })
    const body = parsed.data

    // Resolve escola
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id)
    if (!escolaId) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 400 })
    const authz = await authorizeEscolaAction(supabase as any, escolaId, user.id, ["criar_matricula", "configurar_escola"])
    if (!authz.allowed) return NextResponse.json({ ok: false, error: authz.reason || 'Sem permissão' }, { status: 403 })

    const forwarded = await tryCanonicalFetch(req, `/api/escolas/${escolaId}/rematricula/confirmar`)
    if (forwarded) return forwarded

    type BlockedItem = {
      aluno_id?: string | null;
      matricula_id?: string | null;
      motivos?: string[];
      aluno_nome?: string | null;
      divida_total?: number;
      mensalidades_pendentes?: number;
    }
    type InsertedItem = { aluno_id?: string | null; matricula_id?: string | null; aluno_nome?: string | null }
    const resultsPromocoes: Array<{ origem_turma_id: string; destino_turma_id: string; inserted: number; skipped: number; blocked: BlockedItem[] }> = []

    const pendenciasFinanceiras: Array<{ matricula_id: string | null; motivo: string }> = [];
    const gerarMensalidades = Boolean(body.gerar_mensalidades)

    // Preferir RPC quando disponível (transacional e mais escalável)

    // Process promotions
    if (body.promocoes && body.promocoes.length) {
      for (const p of body.promocoes) {
        {
          const { data, error } = await (supabase as any).rpc('rematricula_em_massa', {
            p_escola_id: escolaId,
            p_origem_turma_id: p.origem_turma_id,
            p_destino_turma_id: p.destino_turma_id,
          })
          if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 })
          const row = Array.isArray(data) ? data[0] : data
          const insertedList = (Array.isArray(row?.inserted) ? row.inserted : []) as InsertedItem[]
          const skippedList = (Array.isArray(row?.skipped) ? row.skipped : []) as BlockedItem[]
          const blockedAlunoIds = Array.from(new Set(skippedList.map((item) => item?.aluno_id).filter(Boolean))) as string[]
          let alunoNomeById = new Map<string, string>()
          if (blockedAlunoIds.length > 0) {
            const { data: alunos } = await supabase
              .from('alunos')
              .select('id, nome')
              .eq('escola_id', escolaId)
              .in('id', blockedAlunoIds)
            alunoNomeById = new Map((alunos || []).map((a: any) => [a.id, a.nome]))
          }
          const blockedEnriched = await enrichBlockedWithDebt(supabase, escolaId, skippedList, alunoNomeById)
          resultsPromocoes.push({
            origem_turma_id: p.origem_turma_id,
            destino_turma_id: p.destino_turma_id,
            inserted: insertedList.length,
            skipped: skippedList.length,
            blocked: blockedEnriched,
          })

          // Reuse the existing scoped annual writer. Do not calculate amounts,
          // dates or discounts in the HTTP route. Report failures separately
          // because the academic RPC has already committed.
          if (gerarMensalidades && insertedList.length > 0) {
            const { data: dest, error: destError } = await supabase.from('turmas')
              .select('session_id').eq('escola_id', escolaId).eq('id', p.destino_turma_id).single();
            for (const item of insertedList) {
              if (destError || !dest?.session_id || !item.matricula_id) {
                pendenciasFinanceiras.push({ matricula_id: item.matricula_id ?? null, motivo: 'Não foi possível resolver a matrícula de destino.' });
                continue;
              }
              const { data: finance, error: financeError } = await supabase.rpc('garantir_vinculo_financeiro_rematricula', {
                p_escola_id: escolaId,
                p_matricula_id: item.matricula_id,
                p_ano_letivo_id: dest.session_id,
              });
              if (financeError || finance?.ok !== true) {
                pendenciasFinanceiras.push({ matricula_id: item.matricula_id, motivo: 'Não foi possível gerar as propinas. Reveja a configuração financeira.' });
              }
            }
          }
        }
      }
    }

    // Fechamento de classes finalistas: a Secretaria não pode transformar
    // todas as matrículas em 'concluido' sem notas nem decisão do GradeEngine.
    // Esta rota legada delega ao MESMO RPC usado pelo fechamento oficial.
    const resultsConclusoes: Array<{
      origem_turma_id: string;
      finalizados: number;
      blocked: BlockedItem[];
    }> = [];
    for (const c of body.concluir_turmas ?? []) {
      const { data: matriculasFinalistas, error: listError } = await supabase
        .from('matriculas')
        .select('id, aluno_id')
        .eq('escola_id', escolaId)
        .eq('turma_id', c.origem_turma_id)
        .eq('ativo', true)
        .in('status', ACTIVE_MATRICULA_STATUSES);
      if (listError) {
        return NextResponse.json({ ok: false, error: 'Não foi possível validar os finalistas da turma.' }, { status: 503 });
      }

      let finalizados = 0;
      const blocked: BlockedItem[] = [];
      for (const matricula of matriculasFinalistas ?? []) {
        const { data: finalizacao, error: finalizacaoError } = await supabase.rpc('finalizar_matricula_blindada', {
          p_escola_id: escolaId,
          p_matricula_id: matricula.id,
          p_motivo: 'Fechamento académico de turma finalista',
          p_is_override_manual: false,
          p_status_override: null,
        });
        if (finalizacaoError || finalizacao?.ok === false) {
          blocked.push({
            aluno_id: matricula.aluno_id,
            matricula_id: matricula.id,
            motivos: [
              String(finalizacao?.message ?? finalizacaoError?.message ?? 'Fechamento académico não autorizado'),
              ...((Array.isArray(finalizacao?.motivos) ? finalizacao.motivos : []) as unknown[]).map(String),
            ],
          });
          continue;
        }
        finalizados++;
      }
      resultsConclusoes.push({ origem_turma_id: c.origem_turma_id, finalizados, blocked });
    }

    const totalInserted = resultsPromocoes.reduce((acc, r) => acc + (r.inserted || 0), 0)
    const totalSkipped = resultsPromocoes.reduce((acc, r) => acc + (r.skipped || 0), 0)

    recordAuditServer({ escolaId, portal: 'secretaria', acao: 'REMATRICULA_CONFIRMAR', entity: 'matriculas', details: { promocoes: body.promocoes?.length ?? 0, concluir_turmas: body.concluir_turmas?.length ?? 0, total_inserted: totalInserted, total_skipped: totalSkipped } }).catch(()=>null)
    return NextResponse.json({
      ok: true,
      results: {
        promocoes: resultsPromocoes,
        conclusoes: resultsConclusoes,
        total_inserted: totalInserted,
        total_skipped: totalSkipped + resultsConclusoes.reduce((sum, row) => sum + row.blocked.length, 0),
        pendencias_financeiras: pendenciasFinanceiras,
        total_finalizados: resultsConclusoes.reduce((sum, row) => sum + row.finalizados, 0),
      },
    })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}

async function enrichBlockedWithDebt(
  supabase: any,
  escolaId: string,
  blocked: Array<{ aluno_id?: string | null; matricula_id?: string | null; motivos?: string[] }>,
  alunoNomeById: Map<string, string>,
) {
  const matriculaIds = blocked.map((item) => item.matricula_id).filter(Boolean) as string[];
  const { data: rows } = matriculaIds.length
    ? await supabase
        .from('mensalidades')
        .select('matricula_id, valor_previsto, valor, valor_pago_total, status')
        .eq('escola_id', escolaId)
        .in('matricula_id', matriculaIds)
    : { data: [] };
  const debtByMatricula = new Map<string, { total: number; count: number }>();
  for (const row of rows ?? []) {
    const balance = Math.max(Number(row.valor_previsto ?? row.valor ?? 0) - Number(row.valor_pago_total ?? 0), 0);
    if (balance <= 0 || ['pago', 'isento', 'cancelado'].includes(String(row.status ?? '').toLowerCase())) continue;
    const current = debtByMatricula.get(row.matricula_id) ?? { total: 0, count: 0 };
    debtByMatricula.set(row.matricula_id, { total: current.total + balance, count: current.count + 1 });
  }
  return blocked.map((item) => {
    const debt = item.matricula_id ? debtByMatricula.get(item.matricula_id) : null;
    return {
      ...item,
      aluno_nome: item.aluno_id ? (alunoNomeById.get(item.aluno_id) ?? null) : null,
      divida_total: debt?.total ?? 0,
      mensalidades_pendentes: debt?.count ?? 0,
    };
  });
}

