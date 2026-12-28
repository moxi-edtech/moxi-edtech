import { createHash, randomUUID } from 'crypto'

/**
 * Boletim trimestral em lote (Secretaria).
 *
 * Contrato fechado no P0 de geradores:
 * - tipo documental canónico `boletim_trimestral` (nunca `declaracao_notas`,
 *   que é emissão final de outro fluxo);
 * - elegível em frequência (activa/ativo/matriculado) e no fecho
 *   (concluido/reprovado); outros estados entram no manifesto como falha;
 * - pré-voo completo (elegibilidade + acesso documental por aluno) antes de
 *   qualquer emissão: lote com falha de pré-voo não emite nenhum documento;
 * - leituras agrupadas e paginadas com contagem exacta (sem N+1 sequencial
 *   nem truncagem silenciosa);
 * - emissão idempotente por matrícula: repetir o lote reutiliza o boletim já
 *   emitido em vez de fabricar outro;
 * - manifesto por matrícula: sucesso/falha nunca são omitidos e um lote
 *   incompleto nunca é anunciado como completo.
 */

export const BOLETIM_BATCH_TIPO = 'boletim_trimestral'
export const BOLETIM_BATCH_STATUSES = ['ativa', 'ativo', 'matriculado', 'concluido', 'reprovado'] as const

type Row = Record<string, any>
export type BoletimBatchFailure = {
  matricula_id: string | null
  aluno_id: string | null
  etapa: 'elegibilidade' | 'acesso' | 'emissao'
  motivo: string
}

const PAGE = 500
const EMIT_CONCURRENCY = 5

async function readAllExact<T extends Row>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; count: number | null; error: unknown }>,
  keyOf: (row: T) => string = (row) => String(row.id),
): Promise<T[] | null> {
  const rows: T[] = []
  const seen = new Set<string>()
  let expected: number | null = null
  for (let from = 0; ; from += PAGE) {
    const { data, count, error } = await page(from, from + PAGE - 1)
    if (error || !data || count === null) return null
    if (expected === null) expected = count
    if (count !== expected) return null
    for (const row of data) {
      const key = keyOf(row)
      if (seen.has(key)) return null
      seen.add(key)
      rows.push(row)
    }
    if (rows.length >= expected) break
    if (data.length === 0) return null
  }
  return rows.length === expected ? rows : null
}

async function mapBounded<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++
        results[index] = await fn(items[index])
      }
    }),
  )
  return results
}

export async function runBoletimBatch(input: {
  supabase: any
  escolaId: string
  escolaNome: string | null
  provinciaCodigo?: string | null
  municipioCodigo?: string | null
  turma: { id: string; nome: string | null; classeNome: string | null; cursoNome: string | null; anoLetivo: number | null }
  anoLetivoId: string
  alunosIds?: string[]
  userId: string
}): Promise<{ status: number; payload: Row }> {
  const { supabase, escolaId, turma, anoLetivoId } = input
  const unavailable = { status: 503, payload: { ok: false, error: 'Não foi possível consultar os dados dos boletins. Tente novamente.' } }

  const matriculas = await readAllExact<Row>((from, to) => {
    let query = supabase
      .from('matriculas')
      .select('id, aluno_id, status, alunos(nome, nome_completo)', { count: 'exact' })
      .eq('escola_id', escolaId)
      .eq('turma_id', turma.id)
      .eq('session_id', anoLetivoId)
      .in('status', [...BOLETIM_BATCH_STATUSES])
      .order('id', { ascending: true })
      .range(from, to)
    if (input.alunosIds?.length) query = query.in('aluno_id', input.alunosIds)
    return query
  })
  if (!matriculas) return unavailable

  const failures: BoletimBatchFailure[] = []
  if (input.alunosIds?.length) {
    const found = new Set(matriculas.map((m) => m.aluno_id))
    for (const alunoId of input.alunosIds) {
      if (!found.has(alunoId)) {
        failures.push({ matricula_id: null, aluno_id: alunoId, etapa: 'elegibilidade', motivo: 'Sem matrícula elegível nesta turma e ano lectivo.' })
      }
    }
  }
  if (matriculas.length === 0) {
    return {
      status: 422,
      payload: { ok: false, error: 'Nenhuma matrícula elegível para emissão.', total: input.alunosIds?.length ?? 0, preparados: 0, failures, snapshots: [] },
    }
  }

  // Acesso documental (mesma regra da emissão individual): pré-voo de todos
  // antes de emitir qualquer um.
  const accessResults = await mapBounded(matriculas, EMIT_CONCURRENCY, async (m) => {
    const { data, error } = await supabase.rpc('documento_individual_acesso', {
      p_escola_id: escolaId,
      p_aluno_id: m.aluno_id,
      p_session_id: anoLetivoId,
      p_tipo: BOLETIM_BATCH_TIPO,
    })
    return { matricula: m, granted: !error && data?.granted === true, consultaFalhou: Boolean(error) }
  })
  if (accessResults.some((r) => r.consultaFalhou)) return unavailable
  for (const r of accessResults) {
    if (!r.granted) {
      failures.push({ matricula_id: r.matricula.id, aluno_id: r.matricula.aluno_id, etapa: 'acesso', motivo: 'Serviço documental não liberado para este aluno.' })
    }
  }
  if (failures.length) {
    return {
      status: 422,
      payload: { ok: false, error: 'Lote não emitido: existem alunos sem elegibilidade ou sem acesso documental.', total: matriculas.length + failures.filter((f) => !f.matricula_id).length, preparados: 0, failures, snapshots: [] },
    }
  }

  const [disciplinasRows, notasRows, existingDocs] = await Promise.all([
    readAllExact<Row>((from, to) =>
      supabase
        .from('turma_disciplinas')
        .select('id, conta_para_media_med, curso_matriz(disciplina_id, disciplinas_catalogo!curso_matriz_disciplina_id_fkey(nome))', { count: 'exact' })
        .eq('escola_id', escolaId)
        .eq('turma_id', turma.id)
        .order('id', { ascending: true })
        .range(from, to),
    ),
    readAllExact<Row>((from, to) =>
      supabase
        .from('vw_boletim_por_matricula')
        .select('matricula_id, disciplina_id, trimestre, nota_final', { count: 'exact' })
        .eq('escola_id', escolaId)
        .in('matricula_id', matriculas.map((m) => m.id))
        .order('matricula_id', { ascending: true })
        .order('disciplina_id', { ascending: true })
        .order('trimestre', { ascending: true })
        .range(from, to),
      (row) => `${row.matricula_id}:${row.disciplina_id}:${row.trimestre}`,
    ),
    readAllExact<Row>((from, to) =>
      supabase
        .from('documentos_emitidos')
        .select('id, aluno_id, dados_snapshot, hash_validacao', { count: 'exact' })
        .eq('escola_id', escolaId)
        .eq('tipo', BOLETIM_BATCH_TIPO)
        .in('aluno_id', matriculas.map((m) => m.aluno_id))
        .order('id', { ascending: true })
        .range(from, to),
    ),
  ])
  if (!disciplinasRows || !notasRows || !existingDocs) return unavailable

  const tdMap = new Map<string, { nome: string; conta: boolean; disciplinaId: string | null }>()
  for (const td of disciplinasRows) {
    tdMap.set(td.id, {
      nome: td?.curso_matriz?.disciplinas_catalogo?.nome ?? 'Disciplina',
      conta: td?.conta_para_media_med !== false,
      disciplinaId: td?.curso_matriz?.disciplina_id ?? null,
    })
  }
  const notasPorMatricula = new Map<string, Map<string, { t1: any; t2: any; t3: any }>>()
  for (const nota of notasRows) {
    if (!nota.disciplina_id) continue
    const porDisciplina = notasPorMatricula.get(nota.matricula_id) ?? new Map()
    const current = porDisciplina.get(nota.disciplina_id) ?? { t1: null, t2: null, t3: null }
    if (Number(nota.trimestre) === 1) current.t1 = nota.nota_final
    if (Number(nota.trimestre) === 2) current.t2 = nota.nota_final
    if (Number(nota.trimestre) === 3) current.t3 = nota.nota_final
    porDisciplina.set(nota.disciplina_id, current)
    notasPorMatricula.set(nota.matricula_id, porDisciplina)
  }
  const existingByMatricula = new Map<string, Row>()
  for (const doc of existingDocs) {
    const matriculaId = doc?.dados_snapshot?.matricula_id
    if (matriculaId && !existingByMatricula.has(matriculaId)) existingByMatricula.set(matriculaId, doc)
  }

  const buildSnapshot = (m: Row) => {
    const porDisciplina = notasPorMatricula.get(m.id)
    return {
      aluno_id: m.aluno_id,
      aluno_nome: m.alunos?.nome_completo || m.alunos?.nome || '',
      matricula_id: m.id,
      turma_id: turma.id,
      turma_nome: turma.nome,
      classe_nome: turma.classeNome,
      curso_nome: turma.cursoNome,
      escola_nome: input.escolaNome,
      escola_provincia_codigo: input.provinciaCodigo ?? null,
      escola_municipio_codigo: input.municipioCodigo ?? null,
      ano_letivo: turma.anoLetivo,
      tipo_documento: BOLETIM_BATCH_TIPO,
      origem_emissao: 'boletim_batch_secretaria',
      resultado: m.status === 'concluido' ? 'Concluído' : m.status === 'reprovado' ? 'Reprovado' : null,
      media_final: null,
      disciplinas: Array.from(tdMap.values()).map((disc) => {
        const notas = disc.disciplinaId ? porDisciplina?.get(disc.disciplinaId) : undefined
        return { nome: disc.nome, conta_para_media_med: disc.conta, t1: notas?.t1 ?? null, t2: notas?.t2 ?? null, t3: notas?.t3 ?? null }
      }),
    }
  }

  const emitResults = await mapBounded(matriculas, EMIT_CONCURRENCY, async (m) => {
    const existing = existingByMatricula.get(m.id)
    if (existing?.dados_snapshot) {
      return { snapshot: { ...existing.dados_snapshot, hash_validacao: existing.hash_validacao ?? existing.dados_snapshot.hash_validacao ?? null }, failure: null }
    }
    const snapshot = buildSnapshot(m)
    const hashValidacao = createHash('sha256').update(`${randomUUID()}-${m.id}-${Date.now()}`).digest('hex')
    const { data: numeroSequencial, error: numeroError } = await supabase.rpc('next_documento_numero', { p_escola_id: escolaId })
    if (numeroError) return { snapshot: null, failure: { matricula_id: m.id, aluno_id: m.aluno_id, etapa: 'emissao' as const, motivo: 'Não foi possível numerar o documento.' } }
    const idempotencyKey = `boletim-trimestral:${escolaId}:${m.id}`
    const { data: doc, error: docError } = await supabase
      .from('documentos_emitidos')
      .insert({
        escola_id: escolaId,
        aluno_id: m.aluno_id,
        numero_sequencial: numeroSequencial ?? null,
        tipo: BOLETIM_BATCH_TIPO,
        dados_snapshot: { ...snapshot, hash_validacao: hashValidacao, numero_sequencial: numeroSequencial ?? null },
        created_by: input.userId,
        hash_validacao: hashValidacao,
        idempotency_key: idempotencyKey,
        idempotency_fingerprint: createHash('sha256').update(JSON.stringify({ escolaId, alunoId: m.aluno_id, tipo: BOLETIM_BATCH_TIPO, matriculaId: m.id })).digest('hex'),
      })
      .select('id, dados_snapshot, hash_validacao')
      .single()
    if (docError || !doc) {
      if (docError?.code === '23505') {
        const { data: replay } = await supabase
          .from('documentos_emitidos')
          .select('id, dados_snapshot, hash_validacao')
          .eq('escola_id', escolaId)
          .eq('idempotency_key', idempotencyKey)
          .maybeSingle()
        if (replay?.dados_snapshot) {
          return { snapshot: { ...replay.dados_snapshot, hash_validacao: replay.hash_validacao ?? null }, failure: null }
        }
      }
      return { snapshot: null, failure: { matricula_id: m.id, aluno_id: m.aluno_id, etapa: 'emissao' as const, motivo: 'Não foi possível emitir o documento.' } }
    }
    return { snapshot: { ...doc.dados_snapshot, hash_validacao: doc.hash_validacao ?? hashValidacao }, failure: null }
  })

  const snapshots = emitResults.filter((r) => r.snapshot).map((r) => r.snapshot)
  const emitFailures = emitResults.filter((r) => r.failure).map((r) => r.failure as BoletimBatchFailure)
  if (emitFailures.length) {
    return {
      status: 207,
      payload: { ok: false, error: 'Emissão incompleta: alguns boletins não foram emitidos. Repetir o lote reutiliza os já emitidos.', total: matriculas.length, preparados: snapshots.length, failures: emitFailures, snapshots },
    }
  }
  return { status: 200, payload: { ok: true, total: matriculas.length, preparados: snapshots.length, failures: [], snapshots } }
}
