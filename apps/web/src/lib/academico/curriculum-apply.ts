import { academicFinanceReleaseReady } from "@/lib/server/academic-finance-release";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import type { CurriculumKey } from "@/lib/academico/curriculum-presets";

export type BuilderTurnos = {
  manha: boolean;
  tarde: boolean;
  noite: boolean;
};

export type { CurriculumKey };

type MatrixKey = string;

export interface AdvancedConfigPayload {
  classes: string[];
  turnos: BuilderTurnos;
  matrix: Record<MatrixKey, boolean>;
  subjects: string[];
  cargaByClass?: Record<string, number>;
  subjectOptionsByPresetId?: Record<string, { classification: 'core' | 'complementar' | 'optativa'; group?: string | null }>;
}

export interface CustomDataPayload {
  label: string;
  associatedPreset: CurriculumKey;
  classes: string[];
  subjects: string[];
}

export interface CurriculumApplyPayload {
  presetKey: CurriculumKey;
  sessionId?: string | null;
  customData?: CustomDataPayload;
  advancedConfig?: AdvancedConfigPayload;
}

export type ApplyCurriculumOptions = {
  supabase: SupabaseClient<Database>;
  escolaId: string;
  presetKey: CurriculumKey;
  customData?: CustomDataPayload;
  advancedConfig?: AdvancedConfigPayload;
  createTurmas?: boolean;
  anoLetivo?: number;
  createCurriculo?: boolean;
  anoLetivoId?: string | null;
};

export type ApplyCurriculumResult = {
  curso: { id: string; nome: string; course_code: string | null };
  stats: {
    catalogo_upserted: number;
    matriz_rows: number;
    turmas: number;
    turma_disciplinas: number;
  };
  counts: {
    classes: number;
    subjects: number;
  };
  curriculo?: { id: string; version: number; status: string } | null;
};

export class CurriculumApplyError extends Error {
  constructor(message: string, public readonly code: string, public readonly status: number) {
    super(message);
    this.name = "CurriculumApplyError";
  }
}

/**
 * Compatibility adapter for the two legacy preparation endpoints.
 * The only writer is the existing transactional installer. Publication and
 * generation of turmas remain separate canonical operations.
 */
export async function applyCurriculumPreset(
  options: ApplyCurriculumOptions
): Promise<ApplyCurriculumResult> {
  const { supabase, escolaId, presetKey, anoLetivoId, anoLetivo, customData, advancedConfig } = options;
  if (!anoLetivoId || options.createCurriculo !== true || options.createTurmas) {
    throw new CurriculumApplyError("Seleccione o ano e prepare a matriz antes de publicar ou gerar turmas.", "CURRICULO_PREPARACAO_INVALIDA", 400);
  }
  if (customData?.associatedPreset && customData.associatedPreset !== presetKey) {
    throw new CurriculumApplyError("O modelo associado não corresponde ao curso seleccionado.", "CURRICULO_PRESET_INVALIDO", 400);
  }
  // Retain the explicit UUID/year agreement contract. This is a read only.
  if (anoLetivo !== undefined) {
    const { data: year, error } = await supabase.from("anos_letivos")
      .select("id,ano").eq("escola_id", escolaId).eq("id", anoLetivoId).maybeSingle();
    if (error || !year || Number(year.ano) !== anoLetivo) {
      throw new CurriculumApplyError("Ano lectivo não corresponde à sessão seleccionada.", "ANO_LECTIVO_INVALIDO", 409);
    }
  }
  if (!await academicFinanceReleaseReady(supabase)) {
    throw new CurriculumApplyError("A configuração está temporariamente indisponível. Tente novamente.", "ACADEMIC_CONFIGURATION_TEMPORARILY_UNAVAILABLE", 503);
  }
  const { data, error } = await (supabase as any).rpc("curriculo_install_orchestrated", {
    p_escola_id: escolaId,
    p_preset_key: presetKey,
    p_ano_letivo_id: anoLetivoId,
    p_auto_publish: false,
    p_generate_turmas: false,
    p_custom_data: customData ?? null,
    p_advanced_config: advancedConfig ?? null,
    p_idempotency_key: null,
  });
  if (error) {
    const unavailable = ["42883", "PGRST202"].includes(String(error.code));
    throw new CurriculumApplyError(error.message || "Falha na instalação curricular.",
      unavailable ? "CURRICULUM_ORCHESTRATOR_UNAVAILABLE" : "CURRICULO_INSTALL_FAILED", unavailable ? 503 : 409);
  }
  const result = Array.isArray(data) ? data[0] : data;
  if (result?.ok !== true) {
    throw new CurriculumApplyError(result?.message || result?.error || "Instalação não confirmada.",
      result?.code || "CURRICULO_INSTALL_FAILED", 409);
  }
  const a = result.applied;
  if (!a?.curso_id || !a?.curso_curriculo_id || a.status !== "draft" ||
    typeof a.curso_nome !== "string" || !Number.isInteger(a.version) ||
    ![a.classes_count, a.subjects_count, a.matrix_count].every(n => Number.isInteger(n) && n > 0)) {
    // Do not retry or use an unsafe writer when the SQL contract is out of date.
    throw new CurriculumApplyError("Resultado da instalação incompatível. Consulte o currículo da escola antes de repetir.", "CURRICULO_INSTALL_CONTRACT_MISMATCH", 409);
  }
  return {
    curso: { id: a.curso_id, nome: a.curso_nome, course_code: a.course_code ?? null },
    stats: { catalogo_upserted: a.subjects_count, matriz_rows: a.matrix_count, turmas: 0, turma_disciplinas: 0 },
    counts: { classes: a.classes_count, subjects: a.subjects_count },
    curriculo: { id: a.curso_curriculo_id, version: a.version, status: a.status },
  };
}
