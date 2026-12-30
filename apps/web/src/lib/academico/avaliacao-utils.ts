import { roundPeriodWeightedGrade } from './grade-completeness'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~types/supabase'

type ComponentConfig = { code?: string | null; peso?: number | null; ativo?: boolean | null }

export type AssessmentModelType = 'trimestral' | 'estagio' | 'pap' | 'isencao' | 'final_unica'

type ResolvedModelo = {
  componentes: ComponentConfig[]
  tipo: string
  regras: Record<string, unknown>
  formula: Record<string, unknown>
}

const normalizeComponentes = (raw: unknown): ComponentConfig[] => {
  if (!raw) return []
  if (Array.isArray(raw)) return raw as ComponentConfig[]
  if (typeof raw === 'object' && Array.isArray((raw as any).componentes)) {
    return (raw as any).componentes as ComponentConfig[]
  }
  return []
}

const normalizeFormulaComponentes = (raw: unknown): ComponentConfig[] => {
  if (!raw || typeof raw !== 'object') return []
  const formula = raw as any
  if (Array.isArray(formula.componentes)) return formula.componentes as ComponentConfig[]
  if (Array.isArray(formula.components)) return formula.components as ComponentConfig[]
  return []
}

const emptyResolved: ResolvedModelo = {
  componentes: [],
  tipo: 'trimestral',
  regras: {},
  formula: {},
}

const normalizeResolvedModelo = (data: any): ResolvedModelo => {
  const formula = (data as any).formula ?? {}
  const formulaComponentes = normalizeFormulaComponentes(formula)

  return {
    componentes: formulaComponentes.length
      ? formulaComponentes
      : normalizeComponentes((data as any).componentes),
    tipo: (data as any).tipo ?? 'trimestral',
    regras: (data as any).regras ?? {},
    formula,
  }
}

const resolveDefaultModelo = async (
  supabase: SupabaseClient<Database>,
  escolaId: string,
  cursoId?: string | null,
  configuredModeloAvaliacao?: string | null,
  tipo: AssessmentModelType = 'trimestral'
): Promise<ResolvedModelo | null> => {
  if (cursoId) {
    const { data: courseDefault } = await supabase
      .from('modelos_avaliacao')
      .select('componentes, tipo, regras, formula')
      .eq('escola_id', escolaId)
      .eq('tipo', tipo)
      .eq('curso_id', cursoId)
      .eq('is_default', true)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (courseDefault) return normalizeResolvedModelo(courseDefault)
  }

  if (tipo === 'trimestral' && configuredModeloAvaliacao) {
    const { data: configuredDefault } = await supabase
      .from('modelos_avaliacao')
      .select('componentes, tipo, regras, formula')
      .eq('escola_id', escolaId)
      .eq('tipo', tipo)
      .is('curso_id', null)
      .or(`id.eq.${configuredModeloAvaliacao},nome.eq.${configuredModeloAvaliacao}`)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (configuredDefault) return normalizeResolvedModelo(configuredDefault)
  }

  const { data: globalDefault } = await supabase
    .from('modelos_avaliacao')
    .select('componentes, tipo, regras, formula')
    .eq('escola_id', escolaId)
    .eq('tipo', tipo)
    .is('curso_id', null)
    .eq('is_default', true)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (globalDefault) return normalizeResolvedModelo(globalDefault)

  return null
}

/** Professional default is explicit and never inherits the general school
 * formula or another evaluation type when a model is absent. */
export const resolveProfessionalDefaultModelo = (supabase: SupabaseClient<Database>, escolaId: string, cursoId: string, tipo: 'estagio' | 'pap') =>
  resolveDefaultModelo(supabase, escolaId, cursoId, null, tipo)

const resolveModeloById = async (
  supabase: SupabaseClient<Database>,
  escolaId: string,
  modeloId: string
): Promise<ResolvedModelo | null> => {
  const { data } = await supabase
    .from('modelos_avaliacao')
    .select('componentes, tipo, regras, formula')
    .eq('escola_id', escolaId)
    .eq('id', modeloId)
    .neq('tipo', 'pap')
    .maybeSingle()

  if (!data) return null

  const formula = (data as any).formula ?? {}
  const formulaComponentes = normalizeFormulaComponentes(formula)

  return {
    componentes: formulaComponentes.length
      ? formulaComponentes
      : normalizeComponentes((data as any).componentes),
    tipo: (data as any).tipo ?? 'trimestral',
    regras: (data as any).regras ?? {},
    formula,
  }
}

export const resolveModeloAvaliacao = async (args: {
  supabase: SupabaseClient<Database>
  escolaId: string
  cursoId: string
  classeId: string
  /** Exact offering when reading an operational grade sheet; legacy readers
   * without it retain their existing behavior until fully migrated. */
  turmaDisciplinaId?: string
  matriz: {
    id?: string | null
    curso_curriculo_id?: string | null
    avaliacao_mode?: string | null
    avaliacao_modelo_id?: string | null
    avaliacao_disciplina_id?: string | null
  }
}): Promise<ResolvedModelo> => {
  const { supabase, escolaId, cursoId, classeId, matriz, turmaDisciplinaId } = args

  if (turmaDisciplinaId) {
    const { data, error } = await supabase.from('turma_disciplinas')
      .select('avaliacao_modelo_snapshot, curso_matriz_id')
      .eq('escola_id', escolaId).eq('id', turmaDisciplinaId).maybeSingle()
    // Additive candidate is not installed on the legacy schema. Any other
    // failure is not permission to recalculate against mutable defaults.
    if (error && error.code !== '42703' && error.code !== 'PGRST204') throw error
    if (!error) {
      if (!data || (matriz.id && (data as unknown as { curso_matriz_id: string }).curso_matriz_id !== matriz.id)) {
        throw new Error('RAA_MODEL_OFFERING_INVALID')
      }
      const snapshot = (data as unknown as { avaliacao_modelo_snapshot?: Record<string, unknown> | null }).avaliacao_modelo_snapshot
      if (snapshot != null) {
        if (snapshot.version !== 1 || !['resolvido', 'configuracao_legada'].includes(String(snapshot.estado)) ||
            !['trimestral','estagio','isencao','final_unica'].includes(String(snapshot.tipo))) {
          throw new Error('RAA_MODEL_OFFERING_PENDING')
        }
        return normalizeResolvedModelo(snapshot)
      }
    }
  }

  const { data: configuracoes } = await supabase
    .from('configuracoes_escola')
    .select('avaliacao_config, modelo_avaliacao')
    .eq('escola_id', escolaId)
    .maybeSingle()

  let resolved: ResolvedModelo = {
    ...emptyResolved,
    componentes: normalizeComponentes((configuracoes as any)?.avaliacao_config),
  }

  if (!resolved.componentes.length) {
    const fallback = await resolveDefaultModelo(
      supabase,
      escolaId,
      cursoId,
      (configuracoes as any)?.modelo_avaliacao ?? null
    )
    if (fallback) resolved = fallback
  }

  if (matriz?.avaliacao_mode === 'custom' && matriz?.avaliacao_modelo_id) {
    const custom = await resolveModeloById(supabase, escolaId, matriz.avaliacao_modelo_id)
    if (custom) return custom
  }

  if (matriz?.avaliacao_mode === 'inherit_disciplina' && matriz?.avaliacao_disciplina_id) {
    let matrizQuery = supabase
      .from('curso_matriz')
      .select('avaliacao_modelo_id')
      .eq('escola_id', escolaId)
      .eq('curso_id', cursoId)
      .eq('classe_id', classeId)
      .eq('disciplina_id', matriz.avaliacao_disciplina_id)
    matrizQuery = matriz.curso_curriculo_id
      ? matrizQuery.eq('curso_curriculo_id', matriz.curso_curriculo_id)
      : matrizQuery.eq('ativo', true)
    const { data: matrizBase, error: matrizBaseError } = await matrizQuery.maybeSingle()
    if (matriz.curso_curriculo_id && (matrizBaseError || !matrizBase?.avaliacao_modelo_id)) {
      throw new Error('RAA_MODEL_INHERITANCE_INVALID')
    }

    if (matrizBase?.avaliacao_modelo_id) {
      const custom = await resolveModeloById(supabase, escolaId, matrizBase.avaliacao_modelo_id)
      if (custom) return custom
    }
  }

  return resolved
}

export const buildPesoPorTipo = (componentes: ComponentConfig[]) => {
  const pesoPorTipo = new Map<string, number>()
  for (const comp of componentes) {
    if (!comp?.code || comp?.ativo === false) continue
    const peso = typeof comp.peso === 'number' ? comp.peso : Number(comp.peso)
    if (Number.isFinite(peso)) {
      pesoPorTipo.set(comp.code.toString().trim().toUpperCase(), peso)
    }
  }
  return pesoPorTipo
}

export const buildComponentesAtivos = (componentes: ComponentConfig[]) =>
  componentes
    .filter((comp) => comp?.code && comp?.ativo !== false)
    .map((comp) => comp.code!.toString().trim().toUpperCase())

/** Period contracts are frozen at offering level. Missing or malformed rules
 * must not silently fall back to the school-wide legacy model. */
export function resolvePeriodComponents(model: ResolvedModelo, trimestre: number): ComponentConfig[] {
  const periods = model.formula.raa_106_26_periods
  if (periods === undefined) return model.componentes
  if (!Number.isInteger(trimestre) || trimestre < 1 || trimestre > 3 ||
      model.tipo !== "trimestral" || !periods || typeof periods !== "object" || Array.isArray(periods)) {
    throw new Error("RAA_PERIOD_CONTRACT_INVALID")
  }
  const raw = (periods as Record<string, unknown>)[String(trimestre)]
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("RAA_PERIOD_CONTRACT_INVALID")
  const seen = new Set<string>()
  const components: ComponentConfig[] = []
  for (const item of raw) {
    if (!item || typeof item !== "object" || typeof item.code !== "string" ||
        !["MAC", "NPT"].includes(item.code) || seen.has(item.code) ||
        typeof item.peso !== "number" || !Number.isFinite(item.peso) || item.peso <= 0 ||
        item.ativo === false) throw new Error("RAA_PERIOD_CONTRACT_INVALID")
    seen.add(item.code)
    components.push({ code: item.code, peso: item.peso, ativo: true })
  }
  const profile = model.regras.raa_profile
  if ((profile !== "transition" && profile !== "exam_class") || !seen.has("MAC") ||
      ((trimestre !== 3 || profile === "transition") && !seen.has("NPT")) ||
      (trimestre === 3 && profile === "exam_class" && seen.has("NPT"))) {
    throw new Error("RAA_PERIOD_CONTRACT_INVALID")
  }
  return components
}

/** This is a component preview, not the annual or exam classification. */
export function calculatePeriodComponentPreview(
  components: ComponentConfig[],
  values: Readonly<Record<string, number | null>>,
): number | null {
  if (!components.length) return null
  const entries: {value: number; weight: number}[] = []
  for (const item of components) {
    const value = item.code ? values[item.code] : null
    if (typeof value !== "number" || !Number.isFinite(value) ||
        typeof item.peso !== "number" || !Number.isFinite(item.peso) || item.peso <= 0) return null
    entries.push({value, weight: item.peso})
  }
  // Exam MAC3 is a raw input; callers do not use this as MT3.
  return roundPeriodWeightedGrade(entries)
}

/** Retroactive imports address actual persisted instruments, never a mutable
 * course default. Unmarked legacy instruments are preserved, including NPP.
 * A marked or explicitly resolved contract must authorize the instrument.
 * Unknown/pending contracts fail closed. */
export function originalAssessmentAllowed(snapshot: unknown, term: number, type: unknown, activePeriods?: unknown): boolean {
  if (!Number.isInteger(term) || term < 1 || term > 3 || typeof type !== "string" || !type.trim()) return false
  if (Array.isArray(activePeriods) && activePeriods.length && !activePeriods.includes(term)) return false
  if (snapshot == null) return true // exact historical instrument, no recomputation
  if (typeof snapshot !== "object" || Array.isArray(snapshot)) return false
  const value = snapshot as Record<string,unknown>
  if (value.version !== 1 || !["resolvido","configuracao_legada"].includes(String(value.estado))) return false
  const model = normalizeResolvedModelo(value)
  const marked = model.formula.raa_106_26_periods !== undefined
  if (!marked && value.estado === "configuracao_legada") return true
  const canonical = (code: string) => code.trim().toUpperCase() === "PT" ? "NPT" : code.trim().toUpperCase()
  const codes = buildComponentesAtivos(marked ? resolvePeriodComponents(model,term) : model.componentes)
  return codes.some(code => canonical(code) === canonical(type))
}
