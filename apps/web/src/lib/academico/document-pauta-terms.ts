import { buildComponentesAtivos, buildPesoPorTipo, resolvePeriodComponents } from './avaliacao-utils'
import { aggregatePautaComponentes, buildPautaComponentes, calcularPautaMt, type PautaNotaRow } from './pauta-componentes'

type Modelo = Parameters<typeof resolvePeriodComponents>[0]
type Term = 1 | 2 | 3
export type DocumentGradeRow = Omit<PautaNotaRow, 'avaliacoes'> & {
  id: string
  avaliacoes: ({ trimestre: number | null; tipo?: string | null; nome?: string | null; peso?: number | null }) |
    Array<{ trimestre: number | null; tipo?: string | null; nome?: string | null; peso?: number | null }> | null
}

const canonical = (code: string) => code === 'PT' ? 'NPT' : code
export function documentGradeColumns(modelo: Modelo, trimestre: Term): string[] {
  return [...new Set(buildComponentesAtivos(resolvePeriodComponents(modelo, trimestre)).map(canonical))]
}

export function emptyDocumentTerm() {
  return { mac: null, npp: null, npt: null, mt: null, componentes: {} as Record<string, number | null> }
}

/** Same offering-scoped aggregation and weights as the teacher's grade reader.
 * Official documents must never display a partial quarterly average. */
export function buildLegacyDocumentTerms(rows: readonly DocumentGradeRow[], modelo: Modelo) {
  const periods = ([1, 2, 3] as const).map(trimestre => {
    const config = resolvePeriodComponents(modelo, trimestre)
    const codes = documentGradeColumns(modelo, trimestre)
    const weights = new Map([...buildPesoPorTipo(config)].map(([code, weight]) => [canonical(code), weight]))
    const grouped = aggregatePautaComponentes(rows.filter(row => {
      const assessment = Array.isArray(row.avaliacoes) ? row.avaliacoes[0] : row.avaliacoes
      return assessment?.trimestre === trimestre
    }))
    return { config, codes, weights, grouped }
  })
  return (matriculaId: string, trimestre: Term) => {
    const { config, codes, weights, grouped } = periods[trimestre - 1]
    const built = buildPautaComponentes(grouped.get(matriculaId), codes)
    const complete = codes.length > 0 && codes.every(code => {
      const value = built.componentes[code]
      return typeof value === 'number' && Number.isFinite(value)
    })
    const mt = complete && !built.is_isento
      ? calcularPautaMt({ values: codes.map(tipo => ({ tipo, valor: built.componentes[tipo] ?? null })),
          periodContract: false, averageMode: 'legacy', periodComponents: config, pesoPorTipo: weights })
      : null
    return { mac: built.componentes.MAC ?? null, npp: built.componentes.NPP ?? null,
      npt: built.componentes.NPT ?? null, componentes: built.componentes, mt }
  }
}

/** Read all grades under the existing caller RLS, never another offering or
 * year through PostgREST's optional embedded join. Fail closed on truncation. */
export async function readDocumentGradeNotes(
  supabase: any, escolaId: string, offering: string, year: number,
  enrollmentIds: string[], trimestre?: number,
): Promise<DocumentGradeRow[]> {
  const result: DocumentGradeRow[] = []
  const seen = new Set<string>()
  const size = 250
  for (let start = 0; start < enrollmentIds.length; start += 100) {
    const ids = enrollmentIds.slice(start, start + 100)
    let expected: number | undefined
    let total = 0
    do {
      let query = supabase.from('notas')
        .select('id,valor,is_isento,matricula_id,avaliacoes!inner(trimestre,turma_disciplina_id,tipo,nome,peso,ano_letivo)', { count: 'exact' })
        .eq('escola_id', escolaId).eq('avaliacoes.turma_disciplina_id', offering)
        .eq('avaliacoes.ano_letivo', year).in('matricula_id', ids)
      if (trimestre !== undefined) query = query.eq('avaliacoes.trimestre', trimestre)
      const { data, error, count } = await query.order('id', { ascending: true }).range(total, total + size - 1)
      if (error || !Array.isArray(data) || !Number.isSafeInteger(count) || count < 0 ||
          (expected !== undefined && count !== expected)) throw new Error('Não foi possível consultar todas as notas da pauta.')
      expected = count
      if (data.length !== Math.min(size, count - total)) throw new Error('Leitura incompleta das notas da pauta.')
      for (const row of data as DocumentGradeRow[]) {
        if (seen.has(row.id) || !ids.includes(row.matricula_id)) throw new Error('Âmbito inválido das notas da pauta.')
        seen.add(row.id)
        result.push(row)
      }
      total += data.length
    } while (total < expected!)
  }
  return result
}
