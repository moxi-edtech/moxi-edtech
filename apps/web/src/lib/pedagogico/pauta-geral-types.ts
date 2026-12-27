export type PautaGeralDisciplina = {
  id: string
  nome: string
  /**
   * Componentes trimestrais do modelo efectivo da oferta publicada
   * (ex.: MAC/NPT no ensino geral, MAC/NPP/NPT no técnico), sem a
   * coluna MT. Ausente em payloads legados: MAC/NPT.
   */
  componentes?: string[]
}

export type PautaGeralDisciplinaNotas = {
  mac: number | "-" | "NF"
  npp?: number | "-" | "NF"
  npt: number | "-" | "NF"
  mt: number | "-" | "NF"
  /** Valor por código de componente do modelo da disciplina. */
  componentes?: Record<string, number | "-" | "NF">
}

export type PautaGeralAlunoRow = {
  aluno_id: string
  numero: number
  nome: string
  idade: number | "-"
  sexo: string
  disciplinas: Record<string, PautaGeralDisciplinaNotas>
  obs: string
}

export type PautaGeralMetadata = {
  documentMode?: "conference" | "model"
  provincia: string
  municipio?: string
  provinciaCodigo?: string | null
  municipioCodigo?: string | null
  escola: string
  anoLectivo: string
  turma: string
  curso: string
  classe: string
  turno: string
  trimestre: string
  emissao: string
  diretorTurma: string
  subDirector: string
  diretorGeral: string
  local: string
}

export type PautaGeralPayload = {
  metadata: PautaGeralMetadata
  disciplinas: PautaGeralDisciplina[]
  alunos: PautaGeralAlunoRow[]
}
