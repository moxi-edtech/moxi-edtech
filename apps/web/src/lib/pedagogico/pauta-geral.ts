import { readMarkedDocumentOffers, loadMarkedDocumentRows, raaDocumentKey } from "@/lib/pedagogico/raa-document-contract"
import { Readable } from "node:stream"
import { renderNativePauta, useNativeProcessor } from "../runtime/native-processor-client"
import { loadDocumentCurricularSelections, documentSubjectEligible, type CurricularSelection } from "@/lib/academico/matricula-curricular"
import { renderToBuffer, renderToStream, type DocumentProps } from "@react-pdf/renderer"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "~types/supabase"
import { createElement, type ReactElement } from "react"
import { applyKf2ListInvariants } from "@/lib/kf2"
import { GradeEngine, type RawGradeRow, type GradeWeights } from "@/lib/pedagogico/grade-engine"
import { ACTIVE_MATRICULA_STATUSES } from "@/lib/matriculas/status"
import {
  buildPesoPorTipo,
  resolveModeloAvaliacao,
} from "@/lib/academico/avaliacao-utils"
import type {
  PautaGeralPayload,
  PautaGeralDisciplinaNotas,
  PautaGeralAlunoRow,
} from "@/lib/pedagogico/pauta-geral-types"
import { PautaGeralV1 } from "@/templates/pdf/ministerio/PautaGeralV1"
import { lerTerritorioEscola } from "@/lib/documentos/escolaTerritorio.server"

type Client = SupabaseClient<Database>

const normalizeTipo = (tipo?: string | null) => {
  const normalized = (tipo ?? "").trim().toUpperCase()
  if (normalized === "NPT" || normalized === "PT") return "NPT"
  return normalized
}

const averageOrNull = (values: number[]) => {
  if (!values.length) return null
  const sum = values.reduce((acc, value) => acc + value, 0)
  return Number((sum / values.length).toFixed(2))
}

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

export async function buildPautaGeralPayload({
  supabase,
  escolaId,
  turmaId,
  periodoNumero,
  loadSelections,
  markedDocumentClient,
}: {
  supabase: Client
  escolaId: string
  turmaId: string
  periodoNumero: number
  loadSelections?: (ids: string[]) => Promise<Map<string, CurricularSelection>>
  // undefined: interactive authenticated caller; null: batch without a verified actor.
  markedDocumentClient?: Client | null
}): Promise<PautaGeralPayload> {
  const {
    metadata,
    disciplinas,
    turmaDisciplinaToDisciplina,
    cursoId,
    classeId,
    matrizByDisciplina,
  } = await buildPautaGeralBase({
    supabase,
    escolaId,
    turmaId,
    periodoNumero,
  })
  const turmaDisciplinaIds = Array.from(turmaDisciplinaToDisciplina.keys())
  const marked = await readMarkedDocumentOffers(supabase, escolaId, turmaId)
  const markedBySubject = new Map<string,string>()
  for (const id of marked) {
    const subject = turmaDisciplinaToDisciplina.get(id)?.id
    if (!subject || markedBySubject.has(subject) || [...turmaDisciplinaToDisciplina.values()].filter(d=>d.id===subject).length!==1)
      throw new Error('RAA_DOCUMENT_OFFERING_AMBIGUOUS')
    markedBySubject.set(subject,id)
  }
  const legacyOfferings = turmaDisciplinaIds.filter(id=>!marked.has(id))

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

  matriculasQuery = applyKf2ListInvariants(matriculasQuery, { defaultLimit: 1000 })

  const { data: matriculas, error: matriculasError } = await matriculasQuery
  if (matriculasError) throw new Error(matriculasError.message)

  const matriculaRows = (matriculas || []).filter((row: any) => row?.alunos)
  const matriculaIds = matriculaRows.map((row: any) => row.id)
  const curricularSelections = loadSelections ? await loadSelections(matriculaIds) : await loadDocumentCurricularSelections(supabase, escolaId, matriculaIds)

  if (marked.size && matriculaRows.length >= 1000) throw new Error('Turma excede o limite de emissão segura.')
  const freshRows = await loadMarkedDocumentRows(markedDocumentClient === undefined ? supabase : markedDocumentClient, escolaId, turmaId, [...marked], matriculaIds)

  const alunoInfo = new Map<
    string,
    { numero: number; nome: string; idade: number | "-"; sexo: string }
  >()
  // As notas são indexadas pela matrícula, não pelo aluno: nunca misturar IDs.
  const matriculaIdPorAluno = new Map<string, string>()
  matriculaRows.forEach((row: any, index: number) => {
    const aluno = row.alunos
    const numero = row.numero_chamada ?? index + 1
    const sexoRaw = (aluno?.sexo ?? "").toString().toUpperCase()
    matriculaIdPorAluno.set(aluno.id, row.id)
    alunoInfo.set(aluno.id, {
      numero,
      nome: aluno?.nome ?? "Sem nome",
      idade: calculateAge(aluno?.data_nascimento ?? null),
      sexo: sexoRaw === "F" ? "F" : sexoRaw === "M" ? "M" : "-",
    })
  })

  const gradesMap = new Map<
    string,
    { mac: number[]; npt: number[] }
  >()

  if (matriculaIds.length > 0 && legacyOfferings.length > 0) {
    // A pauta completa não pode depender do limite implícito de 1.000 linhas
    // do PostgREST: 25 alunos × 8 disciplinas × 6 avaliações já o excede.
    // O join INNER filtra na base, não após a paginação. Ordem estável por PK.
    const pageSize = 500
    const maxGradeRows = 30000
    for (let offset = 0; ; offset += pageSize) {
      if (offset >= maxGradeRows) {
        throw new Error("Pauta demasiado extensa para emissão segura; divida a consulta.")
      }
      const { data: notasRows, error: notasError } = await supabase
        .from("notas")
        .select("id, valor, matricula_id, avaliacoes!inner ( trimestre, tipo, turma_disciplina_id )")
        .eq("escola_id", escolaId)
        .in("matricula_id", matriculaIds)
        .in("avaliacoes.turma_disciplina_id", legacyOfferings)
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1)

      if (notasError) throw new Error("Não foi possível consultar todas as notas da pauta.")

      for (const row of (notasRows ?? []) as any[]) {
      const avaliacao = Array.isArray(row.avaliacoes) ? row.avaliacoes[0] : row.avaliacoes
      const trimestre = avaliacao?.trimestre as 1 | 2 | 3 | null
      if (!trimestre) continue
      const disciplina = turmaDisciplinaToDisciplina.get(avaliacao?.turma_disciplina_id)
      if (!disciplina) continue

      const tipo = normalizeTipo(avaliacao?.tipo)
      if (!tipo || !["MAC", "NPT"].includes(tipo)) continue

      const key = `${row.matricula_id}:${disciplina.id}:${trimestre}`
      const entry = gradesMap.get(key) ?? { mac: [], npt: [] }
      if (typeof row.valor === "number") {
        if (tipo === "MAC") entry.mac.push(row.valor)
      if (tipo === "NPT") entry.npt.push(row.valor)
      }
      gradesMap.set(key, entry)
      }
      if ((notasRows?.length ?? 0) < pageSize) break
    }
  }

  const rawGrades: RawGradeRow[] = []
  for (const [alunoId, info] of alunoInfo.entries()) {
    for (const disciplina of disciplinas) {
      for (const trimestre of [1, 2, 3] as const) {
        const matriculaId = matriculaIdPorAluno.get(alunoId)
        if (matriculaId && !documentSubjectEligible(curricularSelections, matriculaId, disciplina.id)) continue
        const key = `${matriculaId}:${disciplina.id}:${trimestre}`
        const entry = matriculaId ? gradesMap.get(key) : undefined
        rawGrades.push({
          aluno_id: alunoId,
          aluno_nome: info.nome,
          numero_turma: info.numero,
          disciplina_id: disciplina.id,
          disciplina_nome: disciplina.nome,
          trimestre,
          mac: entry ? averageOrNull(entry.mac) : null,
          npt: entry ? averageOrNull(entry.npt) : null,
        })
      }
    }
  }

  const weightsByDisciplina: Record<string, GradeWeights> = {}
  const matrizEntries = Array.from(matrizByDisciplina.entries())
  await Promise.all(
    matrizEntries.filter(([id])=>!markedBySubject.has(id)).map(async ([disciplinaId, matriz]) => {
      const modelo = await resolveModeloAvaliacao({
        supabase,
        escolaId,
        cursoId,
        classeId,
        matriz,
      })
      const pesoPorTipo = buildPesoPorTipo(modelo.componentes)
      weightsByDisciplina[disciplinaId] = {
        mac: pesoPorTipo.get("MAC"),
        npt: pesoPorTipo.get("NPT") ?? pesoPorTipo.get("PT"),
      }
    })
  )

  const pautaMatrix = GradeEngine.generatePautaMatrix(
    rawGrades,
    undefined,
    weightsByDisciplina
  )
  if (curricularSelections.size && pautaMatrix.length !== matriculaRows.length) throw new Error("Existe uma matrícula sem disciplinas elegíveis.")
  const termKey = `t${periodoNumero}` as "t1" | "t2" | "t3"

  const alunos = pautaMatrix.map((student) => {
    const info = alunoInfo.get(student.aluno_id)
    const disciplinasNotas: Record<string, PautaGeralDisciplinaNotas> = {}
    disciplinas.forEach((disciplina) => {
      const enrollmentId=matriculaIdPorAluno.get(student.aluno_id)
      if(enrollmentId && !documentSubjectEligible(curricularSelections,enrollmentId,disciplina.id)){
        disciplinasNotas[disciplina.id]={mac:"NF",npt:"NF",mt:"NF"}
        return
      }
      const offeringId = markedBySubject.get(disciplina.id)
      if (offeringId) {
        const fresh = enrollmentId ? freshRows.get(raaDocumentKey(enrollmentId,offeringId,periodoNumero)) : undefined
        if (!fresh) throw new Error('RAA_DOCUMENT_SCOPE_INCOMPLETE')
        disciplinasNotas[disciplina.id] = { mac:fresh.mac??'-', npt:fresh.npt??'-', mt:fresh.mt??'-' }
        return
      }
      const subject = student.disciplinas[disciplina.id]
      const term = subject?.[termKey] ?? {
        mac: "-",
        npt: "-",
        mt: "-",
      }
      disciplinasNotas[disciplina.id] = term
    })

    return {
      aluno_id: student.aluno_id,
      numero: info?.numero ?? student.numero_turma,
      nome: info?.nome ?? student.aluno_nome,
      idade: info?.idade ?? "-",
      sexo: info?.sexo ?? "M",
      disciplinas: disciplinasNotas,
      obs: "",
    }
  })

  return {
    metadata,
    disciplinas,
    alunos,
  }
}

export async function renderPautaGeralStream(payload: PautaGeralPayload) {
  if (useNativeProcessor()) return Readable.from([await renderNativePauta("pauta-geral", payload)])
  const element = createElement(PautaGeralV1, payload) as unknown as ReactElement<DocumentProps>
  return renderToStream(element)
}

export async function renderPautaGeralBuffer(payload: PautaGeralPayload) {
  if (useNativeProcessor()) return renderNativePauta("pauta-geral", payload)
  const element = createElement(PautaGeralV1, payload) as unknown as ReactElement<DocumentProps>
  return renderToBuffer(element)
}

export async function buildPautaGeralModeloPayload({
  supabase,
  escolaId,
  turmaId,
  periodoNumero,
  linhas = 20,
}: {
  supabase: Client
  escolaId: string
  turmaId: string
  periodoNumero: number
  linhas?: number
}): Promise<PautaGeralPayload> {
  const { metadata, disciplinas } = await buildPautaGeralBase({
    supabase,
    escolaId,
    turmaId,
    periodoNumero,
  })

  const emptyNotas: PautaGeralDisciplinaNotas = { mac: "-", npt: "-", mt: "-" }
  const alunos: PautaGeralAlunoRow[] = Array.from({ length: linhas }).map((_, index) => {
    const disciplinasNotas: Record<string, PautaGeralDisciplinaNotas> = {}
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
      obs: "",
    }
  })

  return { metadata, disciplinas, alunos }
}

async function buildPautaGeralBase({
  supabase,
  escolaId,
  turmaId,
  periodoNumero,
}: {
  supabase: Client
  escolaId: string
  turmaId: string
  periodoNumero: number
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

  const cursoId = turma.curso_id as string
  const classeId = turma.classe_id as string

  const cursoNome = (turma as any)?.cursos?.nome ?? "—"
  const classeNome = (turma as any)?.classes?.nome ?? "—"

  const [{ data: escola }, territorio] = await Promise.all([
    supabase.from("escolas").select("nome").eq("id", escolaId).maybeSingle(),
    lerTerritorioEscola(supabase, escolaId),
  ])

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
      "id, curso_matriz_id, curso_matriz(disciplina_id, disciplinas_catalogo(id, nome))"
    )
    .eq("escola_id", escolaId)
    .eq("turma_id", turmaId)

  const { data: matrizRows } = await supabase
    .from("curso_matriz")
    .select("disciplina_id, avaliacao_mode, avaliacao_modelo_id, avaliacao_disciplina_id")
    .eq("escola_id", escolaId)
    .eq("curso_id", cursoId)
    .eq("classe_id", classeId)
    .eq("ativo", true)

  const matrizByDisciplina = new Map<string, {
    avaliacao_mode?: string | null
    avaliacao_modelo_id?: string | null
    avaliacao_disciplina_id?: string | null
  }>()
  for (const row of (matrizRows || []) as any[]) {
    if (row?.disciplina_id) {
      matrizByDisciplina.set(row.disciplina_id, {
        avaliacao_mode: row.avaliacao_mode ?? null,
        avaliacao_modelo_id: row.avaliacao_modelo_id ?? null,
        avaliacao_disciplina_id: row.avaliacao_disciplina_id ?? null,
      })
    }
  }

  const disciplinaMap = new Map<string, { id: string; nome: string }>()
  const turmaDisciplinaToDisciplina = new Map<string, { id: string; nome: string }>()

  for (const row of (turmaDisciplinas || []) as any[]) {
    const disciplinaId = row?.curso_matriz?.disciplina_id ?? row?.curso_matriz?.disciplinas_catalogo?.id
    const disciplinaNome =
      row?.curso_matriz?.disciplinas_catalogo?.nome ?? "Disciplina"
    if (!disciplinaId) continue
    if (!disciplinaMap.has(disciplinaId)) {
      disciplinaMap.set(disciplinaId, { id: disciplinaId, nome: disciplinaNome })
    }
    if (row?.id) {
      turmaDisciplinaToDisciplina.set(row.id, { id: disciplinaId, nome: disciplinaNome })
    }
  }

  const disciplinas = Array.from(disciplinaMap.values()).sort((a, b) => a.nome.localeCompare(b.nome))

  return {
    metadata: {
      // Território canónico da escola (códigos Lei 8/25); sem
      // código, omitido no cabeçalho, nunca "Província de —".
      provincia: territorio.provincia ?? "",
      municipio: territorio.municipio ?? undefined,
      provinciaCodigo: territorio.provinciaCodigo,
      municipioCodigo: territorio.municipioCodigo,
      escola: escola?.nome ?? "",
      anoLectivo: turma.ano_letivo ? String(turma.ano_letivo) : "—",
      turma: turma.nome ?? "Turma",
      curso: cursoNome,
      classe: classeNome,
      turno: turma.turno ?? "—",
      trimestre: String(periodoNumero),
      emissao: new Date().toLocaleString("pt-PT"),
      diretorTurma: diretorNome ?? "—",
      subDirector: "—",
      diretorGeral: "—",
      local: "—",
    },
    disciplinas,
    turmaDisciplinaToDisciplina,
    cursoId,
    classeId,
    matrizByDisciplina,
  }
}
