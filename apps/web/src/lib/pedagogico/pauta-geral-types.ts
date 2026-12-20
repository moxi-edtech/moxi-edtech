export type PautaGeralDisciplina = {
  id: string
  nome: string
}

export type PautaGeralDisciplinaNotas = {
  mac: number | "-" | "NF"
  npt: number | "-" | "NF"
  mt: number | "-" | "NF"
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
