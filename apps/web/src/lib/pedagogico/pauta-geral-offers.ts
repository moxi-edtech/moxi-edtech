type LinkedMatrix = {
  id: string
  escola_id: string
  curso_id: string
  classe_id: string
  curso_curriculo_id: string | null
  disciplina_id: string
  avaliacao_mode?: string | null
  avaliacao_modelo_id?: string | null
  avaliacao_disciplina_id?: string | null
  disciplinas_catalogo?: { id: string; nome: string } | null
}

type LinkedOffering = {
  id: string
  curso_matriz_id: string
  curso_matriz: LinkedMatrix | null
}

// A pauta is indexed by subject and cannot safely collapse distinct
// offerings. Each offer must retain the very matrix row it references.
export function indexPautaGeralOffers(
  offers: LinkedOffering[],
  scope: { escolaId: string; cursoId: string; classeId: string },
) {
  const disciplinaMap = new Map<string, { id: string; nome: string }>()
  const turmaDisciplinaToDisciplina = new Map<string, { id: string; nome: string }>()
  const matrizByDisciplina = new Map<string, LinkedMatrix>()
  for (const row of offers) {
    const matriz = row.curso_matriz
    if (!row.id || !matriz || matriz.id !== row.curso_matriz_id ||
        !matriz.disciplina_id || matriz.escola_id !== scope.escolaId ||
        matriz.curso_id !== scope.cursoId || matriz.classe_id !== scope.classeId ||
        !matriz.disciplinas_catalogo || matriz.disciplinas_catalogo.id !== matriz.disciplina_id) {
      throw new Error("Oferta sem vínculo curricular válido nesta turma.")
    }
    const disciplina = { id: matriz.disciplina_id, nome: matriz.disciplinas_catalogo.nome }
    if (matrizByDisciplina.has(disciplina.id) || turmaDisciplinaToDisciplina.has(row.id)) {
      throw new Error(`A disciplina ${disciplina.nome} tem mais de uma oferta nesta turma.`)
    }
    matrizByDisciplina.set(disciplina.id, matriz)
    disciplinaMap.set(disciplina.id, disciplina)
    turmaDisciplinaToDisciplina.set(row.id, disciplina)
  }
  return { disciplinaMap, turmaDisciplinaToDisciplina, matrizByDisciplina }
}
