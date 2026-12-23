import assert from "node:assert/strict"
import { test } from "node:test"
import { indexPautaGeralOffers } from "../../src/lib/pedagogico/pauta-geral-offers"

const scope = { escolaId: "school", cursoId: "course", classeId: "class" }
const matrix = {
  id: "matrix-v1", escola_id: "school", curso_id: "course", classe_id: "class",
  curso_curriculo_id: "v1", disciplina_id: "history",
  avaliacao_modelo_id: "model-v1", disciplinas_catalogo: { id: "history", nome: "História" }
}
const offer = { id: "offer-1", curso_matriz_id: matrix.id, curso_matriz: matrix }

test("pauta uses the original curriculum version and exact offer", () => {
  const indexed = indexPautaGeralOffers([offer], scope)
  assert.equal(indexed.matrizByDisciplina.get("history")?.curso_curriculo_id, "v1")
  assert.equal(indexed.matrizByDisciplina.get("history")?.avaliacao_modelo_id, "model-v1")
  assert.equal(indexed.turmaDisciplinaToDisciplina.get("offer-1")?.id, "history")
})

test("pauta rejects substituted matrix, wrong scope, missing FK and duplicate subject", () => {
  for (const invalid of [
    { ...offer, curso_matriz: { ...matrix, id: "matrix-v2", curso_curriculo_id: "v2" } },
    { ...offer, curso_matriz: { ...matrix, escola_id: "another-school" } },
    { ...offer, curso_matriz: { ...matrix, curso_id: "another-course" } },
    { ...offer, curso_matriz: { ...matrix, classe_id: "another-class" } },
    { ...offer, curso_matriz: null },
  ]) assert.throws(() => indexPautaGeralOffers([invalid], scope), /vínculo curricular/)
  assert.throws(() => indexPautaGeralOffers([offer, { ...offer, id: "offer-2" }], scope), /mais de uma oferta/)
})
