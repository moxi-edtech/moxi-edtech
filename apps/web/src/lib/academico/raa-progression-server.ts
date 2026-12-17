import type { RaaAcademicStatus } from "@/lib/academico/raa-eligibility"
import { resolveRaaProgression, type RaaProgressionResult } from "@/lib/academico/raa-progression"
import { resolveRegimeAcademico, type RegimeAcademico } from "@/lib/academico/regime-academico"
import { resolveRaaDecretoEligibility, type RaaDecretoRegime, type RaaDecretoResult } from "@/lib/academico/raa-decreto-eligibility"

const canonicalStatuses = new Set<RaaAcademicStatus>([
  "aprovado",
  "recurso",
  "reprovado",
  "reprovado_por_faltas",
  "reprovado_por_indisciplina",
  "pendente_dados",
  "pendente_formula",
])

type CanonicalRaaLink = {
  id: string
  disciplina_id: string
  carga_horaria_semanal: number | null
  classificacao: string | null
}

/** inherit_school leaves avaliacao_disciplina_id empty by design.
 * Resolve the subject from the curriculum matrix, as the grade writer does.
 * Missing curriculum links must fail closed, never skip assessed subjects.
 */
async function loadCanonicalRaaLinks(
  supabase: any, escolaId: string, turmaId: string,
): Promise<CanonicalRaaLink[]> {
  const { data: links, error: linksError } = await supabase
    .from("turma_disciplinas")
    .select("id,avaliacao_disciplina_id,curso_matriz_id,carga_horaria_semanal,classificacao,conta_para_media_med")
    .eq("escola_id", escolaId).eq("turma_id", turmaId).limit(150)
  if (linksError) throw new Error("Não foi possível carregar as disciplinas da turma.")
  if ((links ?? []).length >= 150) {
    throw new Error("A turma excede o limite de disciplinas verificáveis; revise o currículo antes da decisão.")
  }
  const matrixIds = Array.from(new Set((links ?? [])
    .map((row: any) => row.curso_matriz_id).filter(Boolean))) as string[]
  const { data: matrices, error: matricesError } = matrixIds.length
    ? await supabase.from("curso_matriz")
        .select("id,disciplina_id,avaliacao_disciplina_id,conta_para_media_med")
        .eq("escola_id", escolaId).in("id", matrixIds)
    : { data: [], error: null }
  if (matricesError) throw new Error("Não foi possível confirmar a matriz curricular.")
  const matrixById = new Map<string, any>((matrices ?? [])
    .map((row: any) => [row.id, row]))
  return (links ?? []).flatMap((row: any): CanonicalRaaLink[] => {
    const matrix = matrixById.get(row.curso_matriz_id)
    // Legacy links with an explicit assessment subject do not require a matrix.
    if (!matrix && !row.avaliacao_disciplina_id) {
      throw new Error("Matriz curricular em falta para a disciplina.")
    }
    if (row.conta_para_media_med === false ||
        (row.conta_para_media_med == null && matrix?.conta_para_media_med === false)) return []
    const canonicalId = row.avaliacao_disciplina_id ??
      matrix?.avaliacao_disciplina_id ?? matrix?.disciplina_id
    if (!canonicalId) throw new Error("Disciplina curricular sem identificador canónico.")
    return [{
      id: row.id,
      disciplina_id: String(canonicalId),
      carga_horaria_semanal: row.carga_horaria_semanal,
      classificacao: row.classificacao,
    }]
  })
}

export class RaaProgressionUnavailableError extends Error {
  readonly code: "RAA_PROGRESSION_POLICY_NOT_CONFIGURED" | "ACADEMIC_RESULT_INVALID"

  constructor(code: RaaProgressionUnavailableError["code"], message: string) {
    super(message)
    this.name = "RaaProgressionUnavailableError"
    this.code = code
  }
}

export type RaaProgressionServerResult = {
  progression: RaaProgressionResult
  regime: RegimeAcademico
  disciplinas: Array<{ disciplina_id: string; status: RaaAcademicStatus }>
  frequencia: { percentual_presenca: number | null; frequencia_min_percent: number }
  decreto: RaaDecretoResult | null
  efetivacaoMatriculaBloqueada: boolean
  orientacao: RaaProgressionGuidance
}

export type RaaProgressionGuidance = {
  estado: "pendente" | "bloqueado" | "concluido" | "pronto"
  titulo: string
  mensagem: string
  proximo_passo: string
  acoes: Array<{ id: string; label: string; href: string; prioridade: "principal" | "secundaria" }>
}

function buildGuidance(
  progression: RaaProgressionResult,
  decreto: RaaDecretoResult | null,
  matriculaId: string,
  escolaId: string,
  efetivacaoMatriculaBloqueada = decreto?.efetivacaoMatriculaBloqueada === true,
): RaaProgressionGuidance {
  const query = `?matricula_id=${encodeURIComponent(matriculaId)}`
  const fechamentoHref = `/secretaria/fechamento-academico${query}`
  if (progression.decision === "pendente") {
    const formulaPendente = decreto?.baseLegal?.toLowerCase().includes("mfd")
    return {
      estado: "pendente",
      titulo: formulaPendente ? "Fórmula do resultado pendente" : "Dados académicos pendentes",
      mensagem: formulaPendente
        ? "A decisão está bloqueada porque a fórmula ou os componentes do resultado ainda não estão completos."
        : "A decisão está bloqueada porque faltam notas finais ou dados de frequência para esta matrícula.",
      proximo_passo: formulaPendente
        ? "Concluir a fórmula e os componentes da pauta; depois reexecutar a análise."
        : "Concluir notas e verificar a frequência; depois reexecutar a análise.",
      acoes: formulaPendente
        ? [{ id: "concluir_pauta", label: "Abrir fechamento académico", href: fechamentoHref, prioridade: "principal" }]
        : [
            { id: "concluir_notas", label: "Abrir notas", href: `/secretaria/notas${query}`, prioridade: "principal" },
            { id: "verificar_frequencia", label: "Verificar frequência", href: `/professor/frequencias${query}`, prioridade: "secundaria" },
          ],
    }
  }
  if (progression.decision === "inscricao_condicional") {
    const bloqueada = efetivacaoMatriculaBloqueada
    return {
      estado: bloqueada ? "bloqueado" : "pronto",
      titulo: bloqueada ? "Inscrição condicional pendente de resolução" : "Progressão condicional autorizada",
      mensagem: bloqueada
        ? "O RAA reconhece a inscrição condicional, mas a matrícula ainda não pode ser efetivada."
        : "O RAA autoriza a etapa seguinte com disciplinas pendentes que continuarão rastreadas.",
      proximo_passo: bloqueada
        ? "Concluir o recurso ou exame indicado pelo RAA e verificar novamente."
        : "Continuar a rematrícula preservando as disciplinas pendentes.",
      acoes: bloqueada
        ? [{ id: "abrir_recursos", label: "Abrir recursos e reapreciações", href: `/secretaria/raa/reapreciacoes${query}`, prioridade: "principal" }]
        : [{ id: "continuar_matricula", label: "Continuar rematrícula", href: `/secretaria/rematricula${query}`, prioridade: "principal" }],
    }
  }
  if (progression.decision === "recurso") {
    return {
      estado: "bloqueado",
      titulo: "Recurso disponível",
      mensagem: "A matrícula não deve avançar sem tratar as disciplinas elegíveis para recurso.",
      proximo_passo: "Rever as disciplinas negativas e abrir ou acompanhar o recurso correspondente.",
      acoes: [{ id: "abrir_recursos", label: "Abrir recursos e reapreciações", href: `/secretaria/raa/reapreciacoes${query}`, prioridade: "principal" }],
    }
  }
  if (progression.decision === "retido") {
    return {
      estado: "pronto",
      titulo: "Repetição da mesma classe",
      mensagem: "O RAA determinou retenção por aproveitamento. O aluno pode ser rematriculado na mesma classe.",
      proximo_passo: "Continuar a rematrícula escolhendo uma turma da mesma classe no ano letivo destino.",
      acoes: [{ id: "continuar_matricula", label: "Continuar rematrícula", href: `/secretaria/rematricula${query}`, prioridade: "principal" }],
    }
  }
  if (progression.decision === "retido_por_faltas") {
    return {
      estado: "bloqueado",
      titulo: "Retenção por faltas",
      mensagem: "A retenção decorre de faltas e exige validação da regra escolar antes da nova matrícula.",
      proximo_passo: "Rever a frequência e a regra aplicável antes de autorizar a repetição.",
      acoes: [{ id: "rever_decisao", label: "Rever frequência e decisão", href: `/secretaria/operacoes-academicas/fechamento-academico${query}`, prioridade: "principal" }],
    }
  }
  if (progression.decision === "retido_por_indisciplina") {
    return {
      estado: "bloqueado",
      titulo: "Retenção por indisciplina",
      mensagem: "A retenção decorre de decisão disciplinar e não autoriza rematrícula automática.",
      proximo_passo: "Registar ou confirmar a decisão administrativa aplicável antes de criar uma nova matrícula.",
      acoes: [{ id: "rever_indisciplina", label: "Abrir decisão disciplinar", href: `/secretaria/raa/indisciplina${query}`, prioridade: "principal" }],
    }
  }
  if (progression.decision === "transitou" || progression.decision === "concluiu") {
    return {
      estado: "concluido",
      titulo: progression.decision === "concluiu" ? "Ciclo concluído" : "Transição autorizada",
      mensagem: "A decisão jurídica está completa e pode ser usada pelo fluxo de matrícula.",
      proximo_passo: progression.decision === "concluiu" ? "Emitir ou consultar os documentos finais." : "Continuar para a confirmação da matrícula seguinte.",
      acoes: [{ id: "continuar_matricula", label: "Continuar matrícula", href: `/secretaria/rematricula${query}`, prioridade: "principal" }],
    }
  }
  return {
    estado: "pronto",
    titulo: "Análise disponível",
    mensagem: "A decisão académica está disponível para o próximo passo operacional.",
    proximo_passo: "Rever o resultado e continuar no fluxo de matrícula.",
    acoes: [{ id: "continuar_matricula", label: "Continuar matrícula", href: `/secretaria/rematricula${query}`, prioridade: "principal" }],
  }
}

function decretoRegime(regime: RegimeAcademico): RaaDecretoRegime | null {
  if (regime.nivel_ensino === "eja") {
    if (regime.modulo_numero === 1) return "eja_modulo_1"
    if (regime.modulo_numero === 2) return "eja_modulo_2"
    if (regime.modulo_numero === 3) return "eja_modulo_3"
    if (regime.ano_numero === 1) return "eja_ano_1"
    if (regime.ano_numero === 2) return "eja_ano_2"
  }
  if (regime.classe_num != null && regime.classe_num >= 6 && regime.classe_num <= 12) {
    return `classe_${regime.classe_num}` as RaaDecretoRegime
  }
  return null
}

export async function resolveDecretoDecision(
  supabase: any,
  escolaId: string,
  matriculaId: string,
  turmaId: string,
  regime: RegimeAcademico,
  disciplinaIds: string[],
) {
  // The technical legal policy is resolved in PostgreSQL. Do not recompute
  // it using the general-education decree or a frontend fallback.
  if (regime.politica_academica === "pendente_homologacao_tecnica") return null
  if (regime?.nivel_ensino === "eja" && regime.escala === "qualitativa") {
    const { data, error } = await supabase.rpc("resolve_raa_eja_oficial", {
      p_escola_id: escolaId, p_matricula_id: matriculaId,
    })
    if (error || !data?.decreto) throw new Error("Não foi possível confirmar a avaliação qualitativa oficial.")
    return data.decreto as RaaDecretoResult
  }
  const codigoRegime = decretoRegime(regime)
  if (!codigoRegime || disciplinaIds.length === 0) return null

  const [canonical, linkRows, { data: catalogo, error: catalogoError }] = await Promise.all([
    Promise.all(disciplinaIds.map(async (disciplinaId) => {
      const { data, error } = await supabase.rpc("resolve_estado_resultado", {
        p_matricula_id: matriculaId, p_disciplina_id: disciplinaId,
      })
      if (error || !data?.status || !canonicalStatuses.has(data.status)) throw new Error("Não foi possível confirmar o resultado oficial da disciplina.")
      return { disciplina_id: disciplinaId, nota_final: data.nota ?? null, status: data.status }
    })),
    loadCanonicalRaaLinks(supabase, escolaId, turmaId),
    supabase
      .from("disciplinas_catalogo")
      .select("id, nome, area, carga_horaria_semana")
      .eq("escola_id", escolaId)
      .in("id", disciplinaIds),
  ])

  if (catalogoError) throw new Error("Não foi possível confirmar o currículo da matrícula.")
  const { data: absences, error: absencesError } = await supabase.rpc("raa_faltas_atuais", {
    p_escola_id: escolaId, p_matricula_id: matriculaId,
  })
  if (absencesError || !absences?.faltas_por_turma_disciplina) throw new Error("Não foi possível confirmar as faltas e justificações oficiais.")
  const faltasPorTurmaDisciplina = new Map<string, number[]>(Object.entries(absences.faltas_por_turma_disciplina))

  const pautaById = new Map<string, any>(canonical.map((row: any) => [String(row.disciplina_id), row]))
  const linkById = new Map<string, CanonicalRaaLink>(linkRows.map((row) => [row.disciplina_id, row]))
  const catalogoById = new Map<string, any>((catalogo ?? []).map((row: any) => [String(row.id), row]))
  const disciplinas = disciplinaIds.map((id) => {
    const row = pautaById.get(id)
    const link = linkById.get(id)
    const catalog = catalogoById.get(id)
    const nome = String(row?.disciplina_nome ?? catalog?.nome ?? "")
    const nomeNormalizado = nome.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    return {
      id,
      nome,
      notaFinal: row?.nota_final == null ? null : Number(row.nota_final),
      area: catalog?.area ?? null,
      especifica: String(link?.classificacao ?? "") === "especifica" || String(catalog?.area ?? "").toLowerCase().includes("especific"),
      linguaPortuguesa: nomeNormalizado.includes("lingua portuguesa") || nomeNormalizado === "portugues",
      matematica: nomeNormalizado.includes("matematica"),
      temposSemanais: Number(link?.carga_horaria_semanal ?? catalog?.carga_horaria_semana ?? 0) || null,
      faltasInjustificadasPorTrimestre: link?.id ? (faltasPorTurmaDisciplina.get(String(link.id)) ?? [0, 0, 0]) : [0, 0, 0],
    }
  })

  const legal = resolveRaaDecretoEligibility({
    regime: codigoRegime,
    disciplinas,
    dadosCompletos: disciplinas.every((d) => d.notaFinal != null) && canonical.every((d) => !["pendente_dados", "pendente_formula"].includes(d.status)),
    indisciplinaGrave: canonical.some((d) => d.status === "reprovado_por_indisciplina"),
  })
  return legal
}

export async function resolveRaaProgressionForMatricula(
  supabase: any,
  escolaId: string,
  matricula: { id: string; aluno_id?: string | null; turma_id: string },
  options: { canonicalOnly?: boolean } = {},
): Promise<RaaProgressionServerResult> {
  const { data: databaseResult, error: databaseError } = await supabase.rpc(
    "resolve_raa_progression_for_matricula",
    { p_escola_id: escolaId, p_matricula_id: matricula.id },
  )

  if (!databaseError && databaseResult) {
    const decision = databaseResult.decision as RaaProgressionResult["decision"]
    const regime = (databaseResult.regime ?? await resolveRegimeAcademico(supabase, matricula.turma_id)) as RegimeAcademico
    const databaseDisciplinas = (databaseResult.disciplinas ?? []) as Array<{ disciplina_id: string; status: RaaAcademicStatus }>
    // The database has already resolved eligibility. Re-reading classifications
    // would incorrectly require a paid boletim to rematriculate.
    const legal = options.canonicalOnly || databaseResult.grade_details_restricted === true ? null : await resolveDecretoDecision(
      supabase,
      escolaId,
      matricula.id,
      matricula.turma_id,
      regime,
      databaseDisciplinas.map((item) => item.disciplina_id),
    )
    const legalProgression = legal
      ? resolveRaaProgression({
          disciplinas: databaseDisciplinas.map(({ disciplina_id, status }) => ({ disciplinaId: disciplina_id, status })),
          etapaAtual: {
            nivelEnsino: regime.nivel_ensino,
            classeNum: regime.classe_num,
            anoNumero: regime.ano_numero,
            moduloNumero: regime.modulo_numero,
            ehClasseExame: regime.eh_classe_exame,
          },
          decretoDecision: legal.decision,
          decretoMatriculaBloqueada: legal.efetivacaoMatriculaBloqueada,
        })
      : null
    const finalProgression = {
      decision: legalProgression?.decision ?? decision,
      destino: legalProgression?.destino ?? databaseResult.destino,
      motivo: legalProgression?.motivo ?? databaseResult.motivo,
      disciplinaIdsPendentes: legalProgression?.disciplinaIdsPendentes ?? (databaseResult.disciplina_ids_pendentes ?? []) as string[],
      etapaDestino: legalProgression?.etapaDestino ?? databaseResult.etapa_destino ?? null,
    }
    const efetivacaoMatriculaBloqueada = legal?.efetivacaoMatriculaBloqueada
      ?? Boolean(databaseResult.efetivacao_matricula_bloqueada)
    return {
      regime,
      disciplinas: databaseDisciplinas,
      frequencia: {
        percentual_presenca: databaseResult.frequencia?.percentual_presenca ?? null,
        frequencia_min_percent: Number(databaseResult.frequencia?.frequencia_min_percent ?? 75),
      },
      progression: finalProgression,
      decreto: legal,
      efetivacaoMatriculaBloqueada,
      orientacao: regime.politica_academica === "pendente_homologacao_tecnica" ? {
        estado: "pendente",
        titulo: "Regime técnico-profissional por homologar",
        mensagem: "É necessário confirmar as regras de avaliação do curso antes de decidir a progressão ou a conclusão.",
        proximo_passo: "Conferir o currículo e as componentes profissionais aplicáveis.",
        acoes: [],
      } : buildGuidance(
        finalProgression,
        legal,
        matricula.id,
        escolaId,
        efetivacaoMatriculaBloqueada,
      ),
    }
  }

  if (databaseError && !/resolve_raa_progression_for_matricula|function .* does not exist/i.test(databaseError.message ?? "")) {
    if (/RAA_PROGRESSION_POLICY_NOT_CONFIGURED/i.test(databaseError.message ?? "")) {
      throw new RaaProgressionUnavailableError(
        "RAA_PROGRESSION_POLICY_NOT_CONFIGURED",
        "A política de progressão da escola ainda não está configurada.",
      )
    }
    if (/ACADEMIC_RESULT_INVALID/i.test(databaseError.message ?? "")) {
      throw new RaaProgressionUnavailableError(
        "ACADEMIC_RESULT_INVALID",
        "O resolvedor não devolveu um estado académico válido.",
      )
    }
    throw databaseError
  }

  if (options.canonicalOnly) throw new RaaProgressionUnavailableError('ACADEMIC_RESULT_INVALID', 'A decisão académica oficial está indisponível.')

  const [links, { data: config, error: configError }] = await Promise.all([
    loadCanonicalRaaLinks(supabase, escolaId, matricula.turma_id),
    supabase
      .from("configuracoes_pedagogicas")
      .select("permitir_inscricao_condicional, permitir_progressao_com_recurso")
      .eq("escola_id", escolaId)
      .maybeSingle(),
  ])

  if (configError || !config) {
    throw new RaaProgressionUnavailableError(
      "RAA_PROGRESSION_POLICY_NOT_CONFIGURED",
      "A política de progressão da escola ainda não está configurada.",
    )
  }

  const disciplinaIds = Array.from(new Set(links.map((row) => row.disciplina_id)))
  const canonicalResults = await Promise.all(
    disciplinaIds.map(async (disciplinaId) => {
      const { data, error } = await supabase.rpc("resolve_estado_resultado", {
        p_matricula_id: matricula.id,
        p_disciplina_id: disciplinaId,
      })
      if (error) throw error
      return { disciplina_id: disciplinaId, status: data?.status as RaaAcademicStatus | undefined }
    }),
  )

  if (canonicalResults.some(({ status }) => !status || !canonicalStatuses.has(status))) {
    throw new RaaProgressionUnavailableError(
      "ACADEMIC_RESULT_INVALID",
      "O resolvedor não devolveu um estado académico válido.",
    )
  }

  const regime = await resolveRegimeAcademico(supabase, matricula.turma_id)
  if (regime.politica_academica === "pendente_homologacao_tecnica") {
    throw new RaaProgressionUnavailableError(
      "RAA_PROGRESSION_POLICY_NOT_CONFIGURED",
      "A política de avaliação e conclusão técnico-profissional ainda não foi homologada.",
    )
  }
  const { data: frequencias, error: frequenciasError } = await supabase
    .from("frequencia_status_periodo")
    .select("faltas, aulas_previstas, frequencia_min_percent")
    .eq("escola_id", escolaId)
    .eq("matricula_id", matricula.id)
    .limit(100)
  if (frequenciasError) throw new Error("Não foi possível carregar a frequência.")

  const frequenciaRows = (frequencias ?? []) as Array<{ faltas: number | null; aulas_previstas: number | null; frequencia_min_percent: number | null }>
  const aulas = frequenciaRows.reduce((sum, row) => sum + Math.max(0, Number(row.aulas_previstas ?? 0)), 0)
  const faltas = frequenciaRows.reduce((sum, row) => sum + Math.max(0, Number(row.faltas ?? 0)), 0)
  const percentualPresenca = aulas > 0 ? Number((((aulas - faltas) / aulas) * 100).toFixed(2)) : null
  const frequenciaMinima = Number(frequenciaRows.find((row) => row.frequencia_min_percent != null)?.frequencia_min_percent ?? 75)

  const statuses = canonicalResults as Array<{ disciplina_id: string; status: RaaAcademicStatus }>
  const progression = resolveRaaProgression({
    disciplinas: statuses.map(({ disciplina_id, status }) => ({ disciplinaId: disciplina_id, status })),
    etapaAtual: {
      nivelEnsino: regime.nivel_ensino,
      classeNum: regime.classe_num,
      anoNumero: regime.ano_numero,
      moduloNumero: regime.modulo_numero,
      ehClasseExame: regime.eh_classe_exame,
    },
    dadosCompletos: statuses.length > 0 && statuses.every(({ status }) => status !== "pendente_dados" && status !== "pendente_formula"),
    permitirInscricaoCondicional: config.permitir_inscricao_condicional === true,
    permitirProgressaoComRecurso: config.permitir_progressao_com_recurso !== false,
    retidoPorFaltas: percentualPresenca != null && percentualPresenca < frequenciaMinima,
  })
  return {
    regime,
    disciplinas: statuses,
    frequencia: { percentual_presenca: percentualPresenca, frequencia_min_percent: frequenciaMinima },
    decreto: null,
    efetivacaoMatriculaBloqueada: false,
    progression,
    orientacao: buildGuidance(progression, null, matricula.id, escolaId),
  }
}
