// UI preview only. PostgreSQL remains the authority for publication.
export const gradeComponentFields = { MAC: "mac1", NPP: "npp1", NPT: "npt1" } as const
export type Component = keyof typeof gradeComponentFields
export type GradeAverageMode = "legacy" | "period" | "deferred"

export function parseGradeAverageMode(value: unknown): GradeAverageMode {
  return value === "period" || value === "deferred" ? value : "legacy"
}

export function resolveGradeAverageMode(hasPeriodContract: boolean, profile: unknown, term: number): GradeAverageMode {
  if (!hasPeriodContract) return "legacy"
  if (profile === "exam_class" && term === 3) return "deferred"
  return "period"
}
type GradeRow = { mac1: number | null; npp1: number | null; npt1: number | null }

export function requiredGradeComponents(configured: readonly string[] | undefined): Component[] | null {
  if (!Array.isArray(configured) || !configured.length || configured.some(code => typeof code !== "string")) return null
  const codes = Array.from(new Set(configured.map(code => {
    const normalized = code.trim().toUpperCase()
    return normalized === "PT" ? "NPT" : normalized
  })))
  // Do not invent a model or silently discard unsupported components.
  if (codes.some(code => !Object.prototype.hasOwnProperty.call(gradeComponentFields, code))) return null
  return codes as Component[]
}

export function missingGradeComponents(row: GradeRow, required: readonly Component[] | null): Component[] {
  if (!required) return []
  return required.filter(code => {
    const value = row[gradeComponentFields[code]]
    return typeof value !== "number" || !Number.isFinite(value)
  })
}

export function gradeCompleteness(rows: readonly GradeRow[], configured: readonly string[] | undefined) {
  const required = requiredGradeComponents(configured)
  if (!required) return { known: false, missing: 0, incomplete: 0, indices: [] as number[], byComponent: {} as Partial<Record<Component, number>> }
  let missing = 0
  const indices: number[] = []
  const byComponent: Partial<Record<Component, number>> = {}
  rows.forEach((row, index) => {
    const absent = missingGradeComponents(row, required)
    if (absent.length) indices.push(index)
    missing += absent.length
    for (const code of absent) byComponent[code] = (byComponent[code] ?? 0) + 1
  })
  return { known: true, missing, incomplete: indices.length, indices, byComponent }
}

/** Preserve the numeric(6,2) input for the reconciled contract. */
export function parseStoredGradeInput(raw: string, max: number): number | null {
  const text=raw.trim()
  if(!text)return null
  if(!/^\d+(?:[.,]\d{1,2})?$/.test(text))throw new Error("Introduza uma nota com até duas casas decimais.")
  const value=Number(text.replace(",","."))
  if(!Number.isFinite(value)||!Number.isFinite(max)||value<0||value>max)throw new Error(`Nota entre 0 e ${max}.`)
  return value
}

/** Exact decimal calculation for non-negative grades. PostgreSQL numeric
 * round(x,0) rounds positive half ties upward. No binary floating-point tie
 * drift; use the decimal representation received from JSON. This is only the
 * candidate's rounding policy, not a certification of Annex III. */
export function roundPeriodWeightedGrade(entries: readonly { value: number; weight: number }[]): number | null {
  if (!entries.length || entries.some(({value,weight}) =>
    !Number.isFinite(value) || value < 0 || value > 20 || !Number.isFinite(weight) || weight <= 0)) return null
  const decimal = (n: number) => {
    const [mantissa, exponent = "0"] = n.toString().split("e")
    const [whole, fraction = ""] = mantissa.split(".")
    const scale = fraction.length - Number(exponent)
    return { coefficient: BigInt(whole + fraction) * (scale < 0 ? 10n ** BigInt(-scale) : 1n), scale: Math.max(scale, 0) }
  }
  const parts = entries.map(({value,weight}) => ({ value: decimal(value), weight: decimal(weight) }))
  const weightScale = Math.max(...parts.map(p => p.weight.scale))
  const valueScale = Math.max(...parts.map(p => p.value.scale))
  let sum = 0n, weights = 0n
  for (const p of parts) {
    const w = p.weight.coefficient * 10n ** BigInt(weightScale - p.weight.scale)
    sum += p.value.coefficient * 10n ** BigInt(valueScale - p.value.scale) * w
    weights += w
  }
  const denominator = weights * 10n ** BigInt(valueScale)
  return denominator > 0n ? Number((2n * sum + denominator) / (2n * denominator)) : null
}

/** Client preview only. The database remains authoritative for official grades.
 * Unknown contracts and incomplete components must not invent a final average.
 * PT is a legacy spelling of NPT, not an additional assessment.
 */
export function calculateGradePreview(
  row: GradeRow,
  weights?: Readonly<Record<string, number>>,
  configured?: readonly string[],
  averageMode: GradeAverageMode = "legacy"
): number | null {
  if (averageMode === "deferred") return null
  const required = requiredGradeComponents(configured)
  if (!required || missingGradeComponents(row, required).length) return null

  const normalizedWeights = new Map<string, number>()
  for (const [raw, value] of Object.entries(weights ?? {})) {
    const key = raw.trim().toUpperCase() === "PT" ? "NPT" : raw.trim().toUpperCase()
    if (normalizedWeights.has(key) && normalizedWeights.get(key) !== value) return null
    normalizedWeights.set(key, value)
  }
  const hasWeights = normalizedWeights.size > 0
  let sum = 0
  let total = 0
  const entries: { value: number; weight: number }[] = []
  for (const code of required) {
    const weight = hasWeights ? normalizedWeights.get(code) : 1
    if (weight == null || !Number.isFinite(weight) || weight <= 0) return null
    entries.push({value: row[gradeComponentFields[code]]!, weight})
    sum += row[gradeComponentFields[code]]! * weight
    total += weight
  }
  if (averageMode === "period") return hasWeights ? roundPeriodWeightedGrade(entries) : null
  return Number.isFinite(sum / total) ? Number((sum / total).toFixed(1)) : null
}

/** A single-pupil grade form must bind the server-confirmed contract to the
 * exact requested origin. Never expose components from a previous selection. */
export function resolveIndividualGradeContract(payload: unknown, scope: {
  alunoId: string; turmaDisciplinaId: string; anoLetivoId: string; historicalMatriculaId?: string | null;
}): {components: Component[]; max: number; mode: GradeAverageMode} | null {
  if (!payload || typeof payload !== "object") return null
  const data=payload as {ok?: unknown; items?: unknown; meta?: Record<string,unknown>}
  if (data.ok !== true || !Array.isArray(data.items) || data.items.length !== 1 || !data.meta) return null
  const row=data.items[0]
  if (!row || row.aluno_id !== scope.alunoId || typeof row.matricula_id !== "string" ||
      (scope.historicalMatriculaId && row.matricula_id !== scope.historicalMatriculaId) || row.is_isento === true) return null
  const meta=data.meta
  if (meta.turma_disciplina_id !== scope.turmaDisciplinaId || meta.ano_letivo_id !== scope.anoLetivoId ||
      meta.entrada_numerica_permitida !== true || typeof meta.nota_maxima !== "number" ||
      !Number.isFinite(meta.nota_maxima) || meta.nota_maxima <= 0 ||
      !["legacy","period","deferred"].includes(String(meta.media_modo))) return null
  const components=requiredGradeComponents(meta.componentes_ativos as string[] | undefined)
  return components ? {components,max:meta.nota_maxima,mode:parseGradeAverageMode(meta.media_modo)} : null
}
