import type { PautaPreviewData } from "@/lib/pedagogico/pauta-preview-projection"
import { assertLegacyDocumentContract } from "@/lib/pedagogico/raa-document-contract"
import { Readable } from "node:stream"
import { loadDocumentCurricularSelections, documentSubjectEligible, type CurricularSelection } from "@/lib/academico/matricula-curricular"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "~types/supabase"
import { applyKf2ListInvariants } from "@/lib/kf2"
import { resolveModeloAvaliacao } from "@/lib/academico/avaliacao-utils"
import { calculateMfdTransicao } from "@/lib/academico/raa-formulas"
import { resolveTransitionRules } from "@/lib/pedagogico/transition-engine"
import { resolveRegimeAcademico } from "@/lib/academico/regime-academico"
import { ACTIVE_MATRICULA_STATUSES } from "@/lib/matriculas/status"
import type {
  PautaAnualPayload,
  PautaAnualDisciplinaNotas,
  PautaAnualAlunoRow,
} from "@/lib/pedagogico/pauta-anual-types"
import { renderPautaAnualPdf } from "@/lib/pedagogico/pauta-pdf"

type Client = SupabaseClient<Database>

const calculateAge = (dateValue: string | null | undefined) => {
  if (!dateValue) return "-"
  const birth = new Date(dateValue)
  if (Number.isNaN(birth.getTime())) return "-"
  const now = new Date()
  let age = now.getFullYear() - birth.getFullYear()
  const monthDiff = now.getMonth() - birth.getMonth()
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < birth.getDate())) {
    age -= 1
  }
  return age >= 0 ? age : "-"
}


type BoletimNotaRow = {
  matricula_id: string | null
  disciplina_id: string | null
  trimestre: number | null
  nota_final: number | null
}

function avaliarResultadoFinal(
  mfds: Array<number | "-">,
  rules: { notaMinimaAprovacao: number; maxNegativasParaRecurso: number }
): "APROVADO" | "REPROVADO" | "RECURSO" | "PENDENTE" {
  if (mfds.length === 0) return "PENDENTE"
  if (mfds.some((mfd) => mfd === "-")) return "PENDENTE"

  let negativas = 0
  for (const mfd of mfds) {
    if (typeof mfd === 'number' && mfd < rules.notaMinimaAprovacao) negativas += 1
  }

  if (negativas === 0) return "APROVADO"
  if (negativas <= rules.maxNegativasParaRecurso) return "RECURSO"
  return "REPROVADO"
}

export async function buildPautaAnualPayload({
  supabase,
  escolaId,
  turmaId,
  loadSelections,
  conferenceProjection,
}: {
  supabase: Client
  escolaId: string
  turmaId: string
  loadSelections?: (ids: string[]) => Promise<Map<string, CurricularSelection>>
  conferenceProjection?: PautaPreviewData
}): Promise<PautaAnualPayload> {
  const { metadata, disciplinas, cursoId, classeId, matrizSample } = await buildPautaAnualBase({
    supabase,
    escolaId,
    turmaId,
  })
  await assertLegacyDocumentContract(supabase, escolaId, turmaId)
  const modelo = await resolveModeloAvaliacao({
    supabase,
    escolaId,
    cursoId,
    classeId,
    matriz: matrizSample ?? {},
  })
  const transitionRules = resolveTransitionRules(
    modelo.regras as Record<string, unknown>
  )
  const matriculaRows: any[] = conferenceProjection ? [...conferenceProjection.roster] : []
  if (!conferenceProjection) {
  let matriculasQuery = supabase
    .from("matriculas")
    .select(
      `
      id,
      numero_chamada,
      alunos!inner (
        id,
        nome,
        data_nascimento,
        sexo
      )
    `
    )
    .eq("escola_id", escolaId)
    .eq("turma_id", turmaId)
    .in("status", ACTIVE_MATRICULA_STATUSES)
    .order("numero_chamada", { ascending: true, nullsFirst: false })

  // Official output must include every enrolment, including classes exceeding
  // a single REST page. Fail explicitly rather than emitting a truncated pauta.
  for (let offset = 0; ; offset += 50) {
    const { data, error } = await matriculasQuery.order("id", { ascending: true }).range(offset, offset + 49)
    if (error) throw new Error(error.message)
    matriculaRows.push(...(data ?? []).filter((row: any) => row?.alunos))
    if ((data?.length ?? 0) < 50) break
    if (offset >= 9950) throw new Error("Turma excede o limite de emissão síncrona. Solicite emissão em lote.")
  }
  }
  const matriculaIds = matriculaRows.map((row: any) => row.id)
  const curricularSelections = conferenceProjection ? new Map<string,CurricularSelection>() : loadSelections ? await loadSelections(matriculaIds) : await loadDocumentCurricularSelections(supabase, escolaId, matriculaIds, true)

  const alunoInfo = new Map<
    string,
    { numero: number; nome: string; idade: number | "-"; sexo: string }
  >()
  matriculaRows.forEach((row: any, index: number) => {
    const aluno = row.alunos
    const numero = row.numero_chamada ?? index + 1
    const sexoRaw = (aluno?.sexo ?? "").toString().toUpperCase()
    alunoInfo.set(aluno.id, {
      numero,
      nome: aluno?.nome ?? "Sem nome",
      idade: conferenceProjection ? aluno.idade ?? "-" : calculateAge(aluno?.data_nascimento ?? null),
      sexo: sexoRaw === "F" ? "F" : "M",
    })
  })

  const regime = await resolveRegimeAcademico(supabase, turmaId)
  if (regime.nivel_ensino === "eja" && regime.escala === "qualitativa") {
    if (conferenceProjection?.has_curricular_choices || [...curricularSelections.values()].some(s=>s.revision)) throw new Error("Selecção curricular EJA ainda indisponível para emissão oficial.")
    const alunos: PautaAnualAlunoRow[] = []
    // Bounded concurrency: this is an official class document, not a dashboard.
    for (let offset = 0; offset < matriculaRows.length; offset += 5) {
      const batch = await Promise.all(matriculaRows.slice(offset, offset + 5).map(async (row: any) => {
        const { data, error } = await (supabase as any).rpc("resolve_raa_eja_oficial", {
          p_escola_id: escolaId, p_matricula_id: row.id,
        })
        if (error || !data || data.decision === "pendente") throw new Error("A pauta EJA exige avaliação qualitativa e frequência oficial completas para todos os alunos.")
        const info = alunoInfo.get(row.alunos.id)!
        const notas: Record<string, PautaAnualDisciplinaNotas> = {}
        for (const discipline of disciplinas) {
          const evidence = data.disciplinas?.find((item: any) => item.disciplina_id === discipline.id)
          if (typeof evidence?.suficiente !== "boolean") throw new Error("Avaliação EJA incompleta. A pauta não foi publicada.")
          notas[discipline.id] = { mt1: "-", mt2: "-", mt3: "-", mfd: evidence.suficiente ? "S" : "NS" }
        }
        const titles: Record<string, string> = { transitou: "TRANSITOU", concluiu: "CONCLUIU", retido: "RETIDO", retido_por_faltas: "RETIDO POR FALTAS", retido_por_indisciplina: "RETIDO POR INDISCIPLINA" }
        return { aluno_id: row.alunos.id, ...info, disciplinas: notas, resultado_final: titles[data.decision] ?? "PENDENTE" }
      }))
      alunos.push(...batch)
    }
    if (!alunos.length) throw new Error("Não existem matrículas para publicar a pauta.")
    return { metadata, disciplinas, alunos, qualitativa: true }
  }

  const disciplinaIds = disciplinas.map((d) => d.id)
  const boletimByAlunoDisc = new Map<string, { t1: number | null; t2: number | null; t3: number | null }>()

  if (matriculaIds.length > 0 && disciplinaIds.length > 0) {
    const { data: boletimRows, error: boletimError } = conferenceProjection ? {data:conferenceProjection.boletim,error:null} : await supabase
      .from("vw_boletim_por_matricula")
      .select("matricula_id, disciplina_id, trimestre, nota_final")
      .eq("turma_id", turmaId)
      .in("matricula_id", matriculaIds)
      .in("disciplina_id", disciplinaIds)

    if (boletimError) throw new Error(boletimError.message)

    for (const row of (boletimRows || []) as BoletimNotaRow[]) {
      if (!row?.matricula_id || !row?.disciplina_id) continue
      const key = `${row.matricula_id}:${row.disciplina_id}`
      const current = boletimByAlunoDisc.get(key) ?? { t1: null, t2: null, t3: null }
      if (row.trimestre === 1) current.t1 = row.nota_final
      if (row.trimestre === 2) current.t2 = row.nota_final
      if (row.trimestre === 3) current.t3 = row.nota_final
      boletimByAlunoDisc.set(key, current)
    }
  }

  const alunos = matriculaRows.map((row: any, index: number) => {
    const alunoId = row?.alunos?.id as string
    const info = alunoInfo.get(alunoId)
    const disciplinasNotas: Record<string, PautaAnualDisciplinaNotas> = {}
    const mfds: Array<number | "-"> = []

    disciplinas.forEach((disciplina) => {
      if (!(conferenceProjection ? row.eligible_subjects.includes(disciplina.id) : documentSubjectEligible(curricularSelections,row.id,disciplina.id))) {
        disciplinasNotas[disciplina.id]={mt1:"NF",mt2:"NF",mt3:"NF",mfd:"NF"}
        return
      }
      const key = `${row.id}:${disciplina.id}`
      const notas = boletimByAlunoDisc.get(key) ?? { t1: null, t2: null, t3: null }
      const mt1 = typeof notas.t1 === "number" ? Number(notas.t1.toFixed(2)) : "-"
      const mt2 = typeof notas.t2 === "number" ? Number(notas.t2.toFixed(2)) : "-"
      const mt3 = typeof notas.t3 === "number" ? Number(notas.t3.toFixed(2)) : "-"

      let mfd: number | "-" = "-"
      if (typeof mt1 === "number" && typeof mt2 === "number" && typeof mt3 === "number") {
        mfd = calculateMfdTransicao(mt1, mt2, mt3) ?? "-"
      }

      if (disciplina.conta_para_media_med !== false) {
        mfds.push(mfd)
      }
      disciplinasNotas[disciplina.id] = { mt1, mt2, mt3, mfd }
    })

    return {
      aluno_id: alunoId,
      numero: info?.numero ?? row.numero_chamada ?? index + 1,
      nome: info?.nome ?? row?.alunos?.nome ?? "Sem nome",
      idade: info?.idade ?? "-",
      sexo: info?.sexo ?? "M",
      disciplinas: disciplinasNotas,
      resultado_final: avaliarResultadoFinal(mfds, transitionRules),
    }
  })

  return {
    metadata,
    disciplinas,
    alunos,
  }
}

export async function renderPautaAnualStream(payload: PautaAnualPayload) {
  return Readable.from([await renderPautaAnualBuffer(payload)])
}

// Geração no servidor com pdf-lib (pauta-pdf): o React-PDF falha no
// Worker em produção e o processador nativo está desactivado.
export async function renderPautaAnualBuffer(payload: PautaAnualPayload, verification?: import("./pauta-validation").PautaVerification | null) {
  return Buffer.from(await renderPautaAnualPdf(payload, verification))
}

export async function buildPautaAnualModeloPayload({
  supabase,
  escolaId,
  turmaId,
  linhas = 20,
}: {
  supabase: Client
  escolaId: string
  turmaId: string
  linhas?: number
}): Promise<PautaAnualPayload> {
  const { metadata, disciplinas } = await buildPautaAnualBase({ supabase, escolaId, turmaId })
  const emptyNotas: PautaAnualDisciplinaNotas = { mt1: "-", mt2: "-", mt3: "-", mfd: "-" }

  const alunos: PautaAnualAlunoRow[] = Array.from({ length: linhas }).map((_, index) => {
    const disciplinasNotas: Record<string, PautaAnualDisciplinaNotas> = {}
    disciplinas.forEach((disciplina) => {
      disciplinasNotas[disciplina.id] = { ...emptyNotas }
    })
    return {
      aluno_id: `modelo-${index + 1}`,
      numero: index + 1,
      nome: "____________________________",
      idade: "-" as const,
      sexo: "-",
      disciplinas: disciplinasNotas,
      resultado_final: "—",
    }
  })

  return { metadata, disciplinas, alunos }
}

async function buildPautaAnualBase({
  supabase,
  escolaId,
  turmaId,
}: {
  supabase: Client
  escolaId: string
  turmaId: string
}) {
  const { data: turma } = await supabase
    .from("turmas")
    .select("id, nome, curso_id, classe_id, ano_letivo, turno, diretor_turma_id, cursos(nome), classes(nome)")
    .eq("id", turmaId)
    .eq("escola_id", escolaId)
    .maybeSingle()

  if (!turma) {
    throw new Error("Turma não encontrada")
  }

  if (!turma.curso_id || !turma.classe_id) {
    throw new Error("Turma sem curso/classe associada")
  }

  const cursoNome = (turma as any)?.cursos?.nome ?? "—"
  const classeNome = (turma as any)?.classes?.nome ?? "—"

  const { data: matrizRows } = await supabase
    .from("curso_matriz")
    .select("avaliacao_mode, avaliacao_modelo_id, avaliacao_disciplina_id")
    .eq("escola_id", escolaId)
    .eq("curso_id", turma.curso_id)
    .eq("classe_id", turma.classe_id)
    .eq("ativo", true)
    .limit(1)

  const matrizSample = (matrizRows || [])[0] as
    | {
        avaliacao_mode?: string | null
        avaliacao_modelo_id?: string | null
        avaliacao_disciplina_id?: string | null
      }
    | undefined

  const { data: escola } = await supabase
    .from("escolas")
    .select("nome,logo_url")
    .eq("id", escolaId)
    .maybeSingle()

  let diretorNome: string | null = null
  if (turma.diretor_turma_id) {
    const { data: diretor } = await supabase
      .from("professores")
      .select("profile_id")
      .eq("id", turma.diretor_turma_id)
        .eq("escola_id", escolaId)
      .maybeSingle()
    if (diretor?.profile_id) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("nome")
        .eq("user_id", diretor.profile_id)
        .maybeSingle()
      diretorNome = (profile as any)?.nome ?? null
    }
  }

  const { data: turmaDisciplinas } = await supabase
    .from("turma_disciplinas")
    .select(
      "id, conta_para_media_med, curso_matriz_id, curso_matriz(disciplina_id, disciplinas_catalogo!curso_matriz_disciplina_id_fkey(id, nome))"
    )
    .eq("escola_id", escolaId)
    .eq("turma_id", turmaId)

  const disciplinaMap = new Map<string, { id: string; nome: string; conta_para_media_med?: boolean }>()
  const turmaDisciplinaToDisciplina = new Map<string, { id: string; nome: string; conta_para_media_med?: boolean }>()

  for (const row of (turmaDisciplinas || []) as any[]) {
    const disciplinaId = row?.curso_matriz?.disciplina_id ?? row?.curso_matriz?.disciplinas_catalogo?.id
    const disciplinaNome =
      row?.curso_matriz?.disciplinas_catalogo?.nome ?? "Disciplina"
    const contaParaMedia = row?.conta_para_media_med !== false
    if (!disciplinaId) continue
    if (!disciplinaMap.has(disciplinaId)) {
      disciplinaMap.set(disciplinaId, {
        id: disciplinaId,
        nome: disciplinaNome,
        conta_para_media_med: contaParaMedia,
      })
    } else if (!contaParaMedia) {
      const existing = disciplinaMap.get(disciplinaId)
      if (existing) {
        existing.conta_para_media_med = false
        disciplinaMap.set(disciplinaId, existing)
      }
    }
    if (row?.id) {
      turmaDisciplinaToDisciplina.set(row.id, {
        id: disciplinaId,
        nome: disciplinaNome,
        conta_para_media_med: contaParaMedia,
      })
    }
  }

  const disciplinas = Array.from(disciplinaMap.values()).sort((a, b) => a.nome.localeCompare(b.nome))

  return {
    metadata: {
      provincia: "—",
      escola: escola?.nome ?? "Escola",
      escolaId,
      logoUrl: escola?.logo_url ?? null,
      anoLectivo: turma.ano_letivo ? String(turma.ano_letivo) : "—",
      turma: turma.nome ?? "Turma",
      curso: cursoNome,
      classe: classeNome,
      turno: turma.turno ?? "—",
      emissao: new Date().toLocaleString("pt-PT"),
      diretorTurma: diretorNome ?? "—",
      subDirector: "—",
      diretorGeral: "—",
      local: "—",
    },
    disciplinas,
    turmaDisciplinaToDisciplina,
    cursoId: turma.curso_id,
    classeId: turma.classe_id,
    matrizSample,
  }
}
