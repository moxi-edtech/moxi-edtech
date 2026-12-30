export type PautaAnualDisciplina = {
  id: string
  nome: string
  conta_para_media_med?: boolean
}

export type PautaAnualDisciplinaNotas = {
  mt1: number | "-" | "NF"
  mt2: number | "-" | "NF"
  mt3: number | "-" | "NF"
  mfd: number | "-" | "NF" | "S" | "NS"
}

export type PautaAnualAlunoRow = {
  aluno_id: string
  numero: number
  nome: string
  idade: number | "-"
  sexo: string
  disciplinas: Record<string, PautaAnualDisciplinaNotas>
  resultado_final: string
}

export type PautaAnualMetadata = {
  documentMode?: "conference" | "model"
  provincia: string
  municipio?: string
  provinciaCodigo?: string | null
  municipioCodigo?: string | null
  escola: string
  /** Canonical school branding; server renderer validates tenant storage path. */
  escolaId?: string
  logoUrl?: string | null
  anoLectivo: string
  turma: string
  curso: string
  classe: string
  turno: string
  emissao: string
  diretorTurma: string
  subDirector: string
  diretorGeral: string
  local: string
}

export type PautaAnualPayload = {
  qualitativa?: boolean
  metadata: PautaAnualMetadata
  disciplinas: PautaAnualDisciplina[]
  alunos: PautaAnualAlunoRow[]
}
