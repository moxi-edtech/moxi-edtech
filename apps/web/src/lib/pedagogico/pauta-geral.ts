import { readMarkedDocumentOffers, loadMarkedDocumentRows, raaDocumentKey, type RaaDocumentBatchScope } from "@/lib/pedagogico/raa-document-contract"
import { Readable } from "node:stream"
import { loadDocumentCurricularSelections, documentSubjectEligible, type CurricularSelection } from "@/lib/academico/matricula-curricular"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "~types/supabase"
import { applyKf2ListInvariants } from "@/lib/kf2"
import { ACTIVE_MATRICULA_STATUSES } from "@/lib/matriculas/status"
import { resolveModeloAvaliacao } from "@/lib/academico/avaliacao-utils"
import { indexPautaGeralOffers } from "./pauta-geral-offers"
import {
  buildLegacyDocumentTerms,
  documentGradeColumns,
  type DocumentGradeRow,
} from "@/lib/academico/document-pauta-terms"
import type {
  PautaGeralPayload,
  PautaGeralDisciplinaNotas,
  PautaGeralAlunoRow,
} from "@/lib/pedagogico/pauta-geral-types"
import { renderPautaGeralPdf } from "@/lib/pedagogico/pauta-pdf"
import { lerTerritorioEscola } from "@/lib/documentos/escolaTerritorio.server"
import { previewTermMap, validatePreviewOfferings, type PautaPreviewData } from "@/lib/pedagogico/pauta-preview-projection"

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

type ModeloDisciplina = {
  modelo: Awaited<ReturnType<typeof resolveModeloAvaliacao>>
  componentes: string[]
}

/**
 * Componentes do modelo efectivo de cada oferta publicada da turma.
 * O snapshot da oferta manda (turmaDisciplinaId); sem snapshot cai na
 * configuração legada, como nos restantes leitores de documentos.
 * Regime não trimestral (Estágio, Projecto/PAP, final única) não é
 * emitido nesta pauta nem ganha fórmula inventada: falha fechado.
 * A política técnica trimestral continua dependente de homologação
 * (#749); aqui só se mostram os componentes do modelo da oferta.
 */
async function resolveModelosPorDisciplina(args: {
  supabase: Client
  escolaId: string
  cursoId: string
  classeId: string
  periodoNumero: number
  disciplinas: Array<{ id: string; nome: string }>
  turmaDisciplinaToDisciplina: Map<string, { id: string; nome: string }>
  matrizByDisciplina: Map<string, {
    id: string
    curso_curriculo_id: string | null
    avaliacao_mode?: string | null
    avaliacao_modelo_id?: string | null
    avaliacao_disciplina_id?: string | null
  }>
}): Promise<Map<string, ModeloDisciplina>> {
  const ofertasPorDisciplina = new Map<string, string[]>()
  for (const [turmaDisciplinaId, disciplina] of args.turmaDisciplinaToDisciplina) {
    const ofertas = ofertasPorDisciplina.get(disciplina.id) ?? []
    ofertas.push(turmaDisciplinaId)
    ofertasPorDisciplina.set(disciplina.id, ofertas)
  }
  const modelos = new Map<string, ModeloDisciplina>()
  await Promise.all(args.disciplinas.map(async (disciplina) => {
    const ofertas = ofertasPorDisciplina.get(disciplina.id) ?? []
    const matriz = args.matrizByDisciplina.get(disciplina.id)
    if (!matriz || ofertas.length !== 1) {
      throw new Error(`A disciplina ${disciplina.nome} não tem uma oferta curricular inequívoca nesta turma.`)
    }
    let resolvido: ModeloDisciplina | null = null
    for (const turmaDisciplinaId of ofertas) {
      const modelo = await resolveModeloAvaliacao({
        supabase: args.supabase,
        escolaId: args.escolaId,
        cursoId: args.cursoId,
        classeId: args.classeId,
        turmaDisciplinaId,
        matriz,
      })
      if (modelo.tipo !== "trimestral") {
        throw new Error(
          `A disciplina ${disciplina.nome} usa um modelo ${modelo.tipo}; a pauta trimestral não emite esse regime.`,
        )
      }
      const componentes = documentGradeColumns(
        modelo, args.periodoNumero as 1 | 2 | 3,
      )
      if (!componentes.length) {
        throw new Error(`Configure os componentes de avaliação de ${disciplina.nome} antes de emitir a pauta.`)
      }
      if (resolvido && resolvido.componentes.join("/") !== componentes.join("/")) {
        throw new Error(`A disciplina ${disciplina.nome} tem ofertas com modelos trimestrais diferentes nesta turma.`)
      }
      resolvido ??= { modelo, componentes }
    }
    modelos.set(disciplina.id, resolvido!)
  }))
  return modelos
}

const valorOuTraco = (valor: number | null | undefined): number | "-" =>
  typeof valor === "number" && Number.isFinite(valor) ? valor : "-"

export async function buildPautaGeralPayload({
  supabase,
  escolaId,
  turmaId,
  periodoNumero,
  loadSelections,
  markedDocumentClient,
  markedDocumentBatchScope,
  conferenceProjection,
}: {
  supabase: Client
  escolaId: string
  turmaId: string
  periodoNumero: number
  loadSelections?: (ids: string[]) => Promise<Map<string, CurricularSelection>>
  // undefined: interactive authenticated caller; null: batch without a verified actor.
  markedDocumentClient?: Client | null
  markedDocumentBatchScope?: RaaDocumentBatchScope
  conferenceProjection?: PautaPreviewData
}): Promise<PautaGeralPayload> {
  const {
    metadata,
    disciplinas: disciplinasBase,
    turmaDisciplinaToDisciplina,
    cursoId,
    classeId,
    matrizByDisciplina,
    anoLetivoNumero,
    anoLetivoId,
  } = await buildPautaGeralBase({
    supabase,
    escolaId,
    turmaId,
    periodoNumero,
  })
  const turmaDisciplinaIds = Array.from(turmaDisciplinaToDisciplina.keys())
  const marked = await readMarkedDocumentOffers(supabase, escolaId, turmaId)
  if (conferenceProjection) validatePreviewOfferings(conferenceProjection, turmaDisciplinaIds, marked)
  const markedBySubject = new Map<string,string>()
  for (const id of marked) {
    const subject = turmaDisciplinaToDisciplina.get(id)?.id
    if (!subject || markedBySubject.has(subject) || [...turmaDisciplinaToDisciplina.values()].filter(d=>d.id===subject).length!==1)
      throw new Error('RAA_DOCUMENT_OFFERING_AMBIGUOUS')
    markedBySubject.set(subject,id)
  }
  const modelosPorDisciplina = await resolveModelosPorDisciplina({
    supabase, escolaId, cursoId, classeId, periodoNumero,
    disciplinas: disciplinasBase, turmaDisciplinaToDisciplina, matrizByDisciplina,
  })
  const disciplinas = disciplinasBase.map((disciplina) => ({
    ...disciplina,
    componentes: modelosPorDisciplina.get(disciplina.id)!.componentes,
  }))

  let matriculaRows: any[]
  if (conferenceProjection) matriculaRows = conferenceProjection.roster
  else {
  let matriculasQuery = supabase
    .from("matriculas")
    .select(
      `
      id,
      numero_chamada,
      alunos (
        id,
        nome,
        data_nascimento,
        sexo
      )
    `, {count:"exact"}
    )
    .eq("escola_id", escolaId)
    .eq("turma_id", turmaId)
    .eq("ativo", true)
    .eq("session_id", anoLetivoId)
    .in("status", ACTIVE_MATRICULA_STATUSES)
    .order("numero_chamada", { ascending: true, nullsFirst: false })

  matriculasQuery = applyKf2ListInvariants(matriculasQuery, { defaultLimit: 1000,maxLimit:1000,order:[{column:"numero_chamada",ascending:true,nullsFirst:false},{column:"id",ascending:true}] })

  const { data: matriculas, error: matriculasError, count: matriculasCount } = await matriculasQuery
  if (matriculasError) throw new Error(matriculasError.message)

  if(!Array.isArray(matriculas)||!Number.isSafeInteger(matriculasCount)||matriculasCount!==matriculas.length||matriculas.some(row=>!row.alunos)) throw new Error("DOCUMENT_BATCH_ROSTER_SCOPE")
  matriculaRows = matriculas
  }
  const matriculaIds = matriculaRows.map((row: any) => row.id)
  const curricularSelections = conferenceProjection ? new Map<string,CurricularSelection>() : loadSelections ? await loadSelections(matriculaIds) : await loadDocumentCurricularSelections(supabase, escolaId, matriculaIds)

  if (!conferenceProjection && matriculaRows.length >= 1000) throw new Error('Turma excede o limite de emissão segura.')
  const freshRows = conferenceProjection ? previewTermMap(conferenceProjection) : await loadMarkedDocumentRows(markedDocumentClient === undefined ? supabase : markedDocumentClient, escolaId, turmaId, [...marked], matriculaIds, markedDocumentBatchScope)

  const alunoInfo = new Map<
    string,
    { numero: number; nome: string; idade: number | "-"; sexo: string }
  >()
  // As notas são indexadas pela matrícula, não pelo aluno: nunca misturar IDs.
  matriculaRows.forEach((row: any, index: number) => {
    const aluno = row.alunos
    const numero = row.numero_chamada ?? index + 1
    const sexoRaw = (aluno?.sexo ?? "").toString().toUpperCase()
    alunoInfo.set(aluno.id, {
      numero,
      nome: aluno?.nome ?? "Sem nome",
      idade: conferenceProjection ? aluno.idade ?? "-" : calculateAge(aluno?.data_nascimento ?? null),
      sexo: sexoRaw === "F" ? "F" : sexoRaw === "M" ? "M" : "-",
    })
  })

  // Notas legadas agrupadas por disciplina e lidas com a mesma
  // agregação dos restantes documentos (document-pauta-terms):
  // componentes do modelo efectivo (inclui NPP técnico), alias
  // PT/NPT, isenção e MT apenas com todos os componentes — nunca
  // média parcial nem filtro fixo MAC/NPT.
  const notasPorDisciplina = new Map<string, DocumentGradeRow[]>()
  if (conferenceProjection) {
    for(const row of conferenceProjection.notes){
      const subject=turmaDisciplinaToDisciplina.get(row.avaliacoes.turma_disciplina_id);
      if(!subject) throw new Error("Âmbito inválido das notas da pauta.");
      const rows=notasPorDisciplina.get(subject.id)??[]; rows.push(row); notasPorDisciplina.set(subject.id,rows);
    }
  } else if (matriculaIds.length > 0 && turmaDisciplinaIds.length > 0) {
    // A pauta completa não pode depender do limite implícito de 1.000 linhas
    // do PostgREST: 25 alunos × 8 disciplinas × 6 avaliações já o excede.
    // O join INNER filtra na base, não após a paginação. Ordem estável por PK.
    const pageSize = 500
    const maxGradeRows = 30000
    for (let offset = 0; ; offset += pageSize) {
      if (offset >= maxGradeRows) {
        throw new Error("Pauta demasiado extensa para emissão segura; divida a consulta.")
      }
      let notasQuery = supabase
        .from("notas")
        .select("id, valor, is_isento, matricula_id, avaliacoes!inner ( trimestre, tipo, turma_disciplina_id, ano_letivo )")
        .eq("escola_id", escolaId)
        .in("matricula_id", matriculaIds)
        .in("avaliacoes.turma_disciplina_id", turmaDisciplinaIds)
        .eq("avaliacoes.trimestre", periodoNumero)
      if (anoLetivoNumero) notasQuery = notasQuery.eq("avaliacoes.ano_letivo", anoLetivoNumero)
      const { data: notasRows, error: notasError } = await notasQuery
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1)

      if (notasError) throw new Error("Não foi possível consultar todas as notas da pauta.")

      for (const row of (notasRows ?? []) as any[]) {
        const avaliacao = Array.isArray(row.avaliacoes) ? row.avaliacoes[0] : row.avaliacoes
        const disciplina = turmaDisciplinaToDisciplina.get(avaliacao?.turma_disciplina_id)
        if (!disciplina) continue
        const rows = notasPorDisciplina.get(disciplina.id) ?? []
        rows.push(row as DocumentGradeRow)
        notasPorDisciplina.set(disciplina.id, rows)
      }
      if ((notasRows?.length ?? 0) < pageSize) break
    }
  }
  // Only explicit exemptions for the selected term, not blank or zero marks.
  // The marked RAA reader remains the source of numeric values and MT.
  const exemptions = new Map<string, Set<string>>()
  for (const [subject, rows] of notasPorDisciplina) {
    for (const row of rows) {
      const a=Array.isArray(row.avaliacoes) ? row.avaliacoes[0] : row.avaliacoes
      if (row.is_isento!==true || a?.trimestre!==periodoNumero) continue
      const raw=a.tipo?.trim().toUpperCase()
      if (!raw) continue
      const key=row.matricula_id+":"+subject
      const codes=exemptions.get(key)??new Set<string>()
      codes.add(raw==="PT"?"NPT":raw)
      exemptions.set(key,codes)
    }
  }
  const termoPorDisciplina = new Map(
    disciplinas
      .filter((disciplina) => !markedBySubject.has(disciplina.id))
      .map((disciplina) => [
        disciplina.id,
        buildLegacyDocumentTerms(
          notasPorDisciplina.get(disciplina.id) ?? [],
          modelosPorDisciplina.get(disciplina.id)!.modelo,
        ),
      ]),
  )

  const alunos = matriculaRows.map((row: any) => {
    const alunoId = row.alunos.id
    const info = alunoInfo.get(alunoId)
    const enrollmentId = row.id as string
    const disciplinasNotas: Record<string, PautaGeralDisciplinaNotas> = {}
    let elegiveis = 0
    disciplinas.forEach((disciplina) => {
      const componentes = modelosPorDisciplina.get(disciplina.id)!.componentes
      if (!(conferenceProjection ? row.eligible_subjects.includes(disciplina.id) : documentSubjectEligible(curricularSelections, enrollmentId, disciplina.id))) {
        disciplinasNotas[disciplina.id] = {
          mac: "NF", npp: "NF", npt: "NF", mt: "NF",
          componentes: Object.fromEntries(componentes.map((codigo) => [codigo, "NF" as const])),
        }
        return
      }
      elegiveis += 1
      const isentoComponents=[...(exemptions.get(enrollmentId+":"+disciplina.id)??[])].filter(c=>componentes.includes(c))
      const offeringId = markedBySubject.get(disciplina.id)
      if (offeringId) {
        const fresh = freshRows.get(raaDocumentKey(enrollmentId, offeringId, periodoNumero))
        if (!fresh) throw new Error('RAA_DOCUMENT_SCOPE_INCOMPLETE')
        disciplinasNotas[disciplina.id] = {
          isentoComponents,
          mac: valorOuTraco(fresh.mac), npt: valorOuTraco(fresh.npt), mt: valorOuTraco(fresh.mt),
          componentes: Object.fromEntries(componentes.map((codigo) => [
            codigo,
            valorOuTraco(codigo === "MAC" ? fresh.mac : codigo === "NPT" ? fresh.npt : null),
          ])),
        }
        return
      }
      const term = termoPorDisciplina.get(disciplina.id)!(enrollmentId, periodoNumero as 1 | 2 | 3)
      disciplinasNotas[disciplina.id] = {
        isentoComponents,
        mac: valorOuTraco(term.mac),
        npp: valorOuTraco(term.npp),
        npt: valorOuTraco(term.npt),
        mt: valorOuTraco(term.mt),
        componentes: Object.fromEntries(
          componentes.map((codigo) => [codigo, valorOuTraco(term.componentes[codigo])]),
        ),
      }
    })
    if ((conferenceProjection || curricularSelections.size) && elegiveis === 0) {
      throw new Error("Existe uma matrícula sem disciplinas elegíveis.")
    }
    return {
      aluno_id: alunoId,
      numero: info?.numero ?? 0,
      nome: info?.nome ?? "Sem nome",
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
  return Readable.from([await renderPautaGeralBuffer(payload)])
}

// Geração no servidor com pdf-lib (pauta-pdf): o React-PDF falha no
// Worker em produção e o processador nativo está desactivado.
export async function renderPautaGeralBuffer(payload: PautaGeralPayload, verification?: import("./pauta-validation").PautaVerification | null) {
  return Buffer.from(await renderPautaGeralPdf(payload, verification))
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
  const base = await buildPautaGeralBase({
    supabase,
    escolaId,
    turmaId,
    periodoNumero,
  })
  const { metadata } = base
  const modelosPorDisciplina = await resolveModelosPorDisciplina({
    supabase, escolaId, periodoNumero,
    cursoId: base.cursoId, classeId: base.classeId,
    disciplinas: base.disciplinas,
    turmaDisciplinaToDisciplina: base.turmaDisciplinaToDisciplina,
    matrizByDisciplina: base.matrizByDisciplina,
  })
  const disciplinas = base.disciplinas.map((disciplina) => ({
    ...disciplina,
    componentes: modelosPorDisciplina.get(disciplina.id)!.componentes,
  }))

  const alunos: PautaGeralAlunoRow[] = Array.from({ length: linhas }).map((_, index) => {
    const disciplinasNotas: Record<string, PautaGeralDisciplinaNotas> = {}
    disciplinas.forEach((disciplina) => {
      disciplinasNotas[disciplina.id] = {
        mac: "-", npp: "-", npt: "-", mt: "-",
        componentes: Object.fromEntries(disciplina.componentes.map((codigo) => [codigo, "-" as const])),
      }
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
    .select("id, nome, curso_id, classe_id, ano_letivo, session_id, turno, diretor_turma_id, cursos(nome), classes(nome)")
    .eq("id", turmaId)
    .eq("escola_id", escolaId)
    .maybeSingle()

  if (!turma) {
    throw new Error("Turma não encontrada")
  }

  if (!turma.curso_id || !turma.classe_id || !turma.session_id) {
    throw new Error("Turma sem curso/classe associada")
  }

  const cursoId = turma.curso_id as string
  const classeId = turma.classe_id as string

  const cursoNome = (turma as any)?.cursos?.nome ?? "—"
  const classeNome = (turma as any)?.classes?.nome ?? "—"

  const [{ data: escola }, territorio] = await Promise.all([
    supabase.from("escolas").select("nome,logo_url").eq("id", escolaId).maybeSingle(),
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

  const { data: turmaDisciplinas, error: turmaDisciplinasError } = await supabase
    .from("turma_disciplinas")
    .select(
      "id, periodos_ativos, curso_matriz_id, curso_matriz(id, escola_id, curso_id, classe_id, curso_curriculo_id, disciplina_id, avaliacao_mode, avaliacao_modelo_id, avaliacao_disciplina_id, disciplinas_catalogo!curso_matriz_disciplina_id_fkey(id, nome))"
    )
    .eq("escola_id", escolaId)
    .eq("turma_id", turmaId)
  if (turmaDisciplinasError) throw new Error("Não foi possível consultar as ofertas curriculares da turma.")

  // The embedded matrix is selected through the exact FK, not from a
  // different active version of the same subject. Archived offers can
  // retain the original model without accidentally selecting today's row.
  const { disciplinaMap, turmaDisciplinaToDisciplina, matrizByDisciplina } =
    indexPautaGeralOffers((turmaDisciplinas ?? []) as any[], { escolaId, cursoId, classeId })

  const activeSubjects = new Set((turmaDisciplinas??[]).filter(row=>!row.periodos_ativos?.length||row.periodos_ativos.includes(periodoNumero)).map(row=>turmaDisciplinaToDisciplina.get(row.id)?.id))
  const disciplinas = Array.from(disciplinaMap.values()).map(d=>({...d,avaliadaNoTrimestre:activeSubjects.has(d.id)})).sort((a, b) => a.nome.localeCompare(b.nome))

  return {
    metadata: {
      // Território canónico da escola (códigos Lei 8/25); sem
      // código, omitido no cabeçalho, nunca "Província de —".
      provincia: territorio.provincia ?? "",
      municipio: territorio.municipio ?? undefined,
      provinciaCodigo: territorio.provinciaCodigo,
      municipioCodigo: territorio.municipioCodigo,
      escola: escola?.nome ?? "",
      escolaId,
      logoUrl: escola?.logo_url ?? null,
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
    anoLetivoNumero: turma.ano_letivo ? Number(turma.ano_letivo) : null,
    anoLetivoId: turma.session_id,
  }
}
