import { calculatePeriodComponentPreview } from './avaliacao-utils'

type PeriodComponents = Parameters<typeof calculatePeriodComponentPreview>[0]

/**
 * Agregação de componentes de pauta partilhada pelos leitores docente
 * (lib/professor/pauta-get) e administrativo (pauta-grid). Uma só regra
 * para média por tipo, alias NPT/PT, isenção e MT — incluindo média
 * diferida do contrato por períodos. Não recalcula fórmulas novas:
 * delega o preview do período ao avaliacao-utils canónico.
 */
export type PautaComponentStats = {
  tipoSum: Record<string, number>
  tipoCount: Record<string, number>
  isIsento: boolean
}

export type PautaNotaRow = {
  valor: number | null
  is_isento?: boolean | null
  matricula_id: string
  avaliacoes:
    | { tipo?: string | null; nome?: string | null; trimestre?: number | null }
    | Array<{ tipo?: string | null; nome?: string | null; trimestre?: number | null }>
    | null
}

export function aggregatePautaComponentes(rows: readonly PautaNotaRow[]) {
  const byMatricula = new Map<string, PautaComponentStats>()
  for (const row of rows) {
    let stats = byMatricula.get(row.matricula_id)
    if (!stats) {
      stats = { tipoSum: {}, tipoCount: {}, isIsento: false }
      byMatricula.set(row.matricula_id, stats)
    }
    if (row.is_isento === true) stats.isIsento = true
    if (typeof row.valor !== 'number') continue
    const avaliacao = Array.isArray(row.avaliacoes) ? row.avaliacoes[0] : row.avaliacoes
    const tipoRaw = avaliacao?.tipo ?? avaliacao?.nome
    const tipo = tipoRaw ? tipoRaw.toString().trim().toUpperCase() : 'OUTRO'
    stats.tipoSum[tipo] = (stats.tipoSum[tipo] ?? 0) + row.valor
    stats.tipoCount[tipo] = (stats.tipoCount[tipo] ?? 0) + 1
  }
  return byMatricula
}

export function pickPautaComponente(
  stats: PautaComponentStats | undefined,
  tipo: string,
): number | null {
  if (!stats) return null
  const count = stats.tipoCount[tipo] ?? 0
  if (count === 0) return null
  return Number(((stats.tipoSum[tipo] ?? 0) / count).toFixed(2))
}

export function resolvePautaComponente(
  stats: PautaComponentStats | undefined,
  tipo: string,
): number | null {
  const raw = pickPautaComponente(stats, tipo)
  if (raw !== null) return raw
  if (tipo === 'NPT') return pickPautaComponente(stats, 'PT')
  return null
}

export function calcularPautaMt(args: {
  values: Array<{ tipo: string; valor: number | null }>
  periodContract: boolean
  averageMode: string
  periodComponents: PeriodComponents
  pesoPorTipo: Map<string, number>
}): number | null {
  const { values, periodContract, averageMode, periodComponents, pesoPorTipo } = args
  if (periodContract) {
    // T3 em classe de exame é componente MAC bruto, não o MT3 final.
    if (averageMode === 'deferred') return null
    return calculatePeriodComponentPreview(
      periodComponents,
      Object.fromEntries(values.map((v) => [v.tipo, v.valor])),
    )
  }
  const valid = values.filter(
    (entry): entry is { tipo: string; valor: number } => typeof entry.valor === 'number',
  )
  if (valid.length === 0) return null
  let weightedSum = 0
  let weightSum = 0
  for (const entry of valid) {
    const peso = pesoPorTipo.get(entry.tipo) ?? 1
    weightedSum += entry.valor * Number(peso)
    weightSum += Number(peso)
  }
  if (weightSum > 0) return Number((weightedSum / weightSum).toFixed(2))
  const avg = valid.reduce((acc, cur) => acc + cur.valor, 0) / valid.length
  return Number(avg.toFixed(2))
}

export function buildPautaComponentes(
  stats: PautaComponentStats | undefined,
  componentesAtivos: readonly string[],
) {
  const componentes = componentesAtivos.reduce<Record<string, number | null>>((acc, tipo) => {
    acc[tipo] = resolvePautaComponente(stats, tipo)
    return acc
  }, {})
  return {
    mac: resolvePautaComponente(stats, 'MAC'),
    npp: resolvePautaComponente(stats, 'NPP'),
    npt: resolvePautaComponente(stats, 'NPT'),
    componentes,
    is_isento: Boolean(stats?.isIsento),
  }
}

export type MtTrimestreResolver = (trimestre: 1 | 2 | 3) => {
  componentesAtivos: readonly string[]
  periodContract: boolean
  averageMode: string
  periodComponents: PeriodComponents
  pesoPorTipo: Map<string, number>
}

/**
 * MT de cada trimestre por matrícula, com a mesma agregação e a
 * mesma regra de MT do trimestre seleccionado (componentes, alias
 * NPT/PT, isenção e MT diferida por trimestre). É o transporte que
 * alimenta a MFD da mini-pauta: trimestre incompleto, diferido ou
 * isento devolve MT null — nunca média parcial inventada.
 */
export function calcularMtPorTrimestre(
  rows: readonly PautaNotaRow[],
  resolveTrimestre: MtTrimestreResolver,
) {
  const porTrimestre = new Map<string, Map<number, PautaNotaRow[]>>()
  for (const row of rows) {
    const avaliacao = Array.isArray(row.avaliacoes) ? row.avaliacoes[0] : row.avaliacoes
    const trimestre = avaliacao?.trimestre
    if (trimestre !== 1 && trimestre !== 2 && trimestre !== 3) continue
    let trimestres = porTrimestre.get(row.matricula_id)
    if (!trimestres) {
      trimestres = new Map()
      porTrimestre.set(row.matricula_id, trimestres)
    }
    const lista = trimestres.get(trimestre) ?? []
    lista.push(row)
    trimestres.set(trimestre, lista)
  }
  const resultado = new Map<string, [number | null, number | null, number | null]>()
  for (const [matriculaId, trimestres] of porTrimestre) {
    const mts = ([1, 2, 3] as const).map((trimestre) => {
      const stats = aggregatePautaComponentes(trimestres.get(trimestre) ?? []).get(matriculaId)
      if (!stats || stats.isIsento) return null
      const regra = resolveTrimestre(trimestre)
      const built = buildPautaComponentes(stats, regra.componentesAtivos)
      // MFD só com trimestres completos: componente em falta não
      // produz MT parcial para alimentar a média final.
      if (regra.componentesAtivos.some((tipo) => typeof built.componentes[tipo] !== 'number')) return null
      return calcularPautaMt({
        values: regra.componentesAtivos.map((tipo) => ({ tipo, valor: built.componentes[tipo] ?? null })),
        periodContract: regra.periodContract,
        averageMode: regra.averageMode,
        periodComponents: regra.periodComponents,
        pesoPorTipo: regra.pesoPorTipo,
      })
    }) as [number | null, number | null, number | null]
    resultado.set(matriculaId, mts)
  }
  return resultado
}
