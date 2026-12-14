// UI preview only. PostgreSQL remains the authority for publication.
const fields = { MAC: "mac1", NPP: "npp1", NPT: "npt1" } as const
type Component = keyof typeof fields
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
  if (!configured?.length) return null
  const codes = Array.from(new Set(configured.map(code => {
    const normalized = code.trim().toUpperCase()
    return normalized === "PT" ? "NPT" : normalized
  })))
  // Do not invent a model or silently discard unsupported components.
  if (codes.some(code => !Object.prototype.hasOwnProperty.call(fields, code))) return null
  return codes as Component[]
}

export function missingGradeComponents(row: GradeRow, required: readonly Component[] | null): Component[] {
  if (!required) return []
  return required.filter(code => {
    const value = row[fields[code]]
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
  for (const code of required) {
    const weight = hasWeights ? normalizedWeights.get(code) : 1
    if (weight == null || !Number.isFinite(weight) || weight <= 0) return null
    sum += row[fields[code]]! * weight
    total += weight
  }
  return Number.isFinite(sum / total) ? Number((sum / total).toFixed(averageMode === "period" ? 2 : 1)) : null
}
