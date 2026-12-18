import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import { MAX_CLASS_GRADE_ROSTER, orderRosterByStudentName } from "../../src/lib/academico/roster-name-order"
import { normalizeListRange } from "../../src/lib/search/applyListQueryDefaults"

test("legacy class grade roster reads past the default list cap and sorts all 56 by Portuguese name", () => {
  const rows = Array.from({ length: 56 }, (_, i) => ({
    id: String(i + 1), numero: i + 1,
    nome: i === 55 ? "Álvaro" : i === 54 ? "Bárbara" : `Carlos ${String(i + 1).padStart(2, "0")}`,
  }))
  const readLimit = MAX_CLASS_GRADE_ROSTER + 1
  const range = normalizeListRange({ limit: readLimit, maxLimit: readLimit })
  const sorted = orderRosterByStudentName(rows.slice(range.from, range.to + 1), row => row.nome, row => row.id)
  assert.equal(sorted.length, 56)
  assert.deepEqual(sorted.slice(0, 2).map(row => [row.nome, row.numero]), [["Álvaro", 56], ["Bárbara", 55]])
  assert.equal(rows[0].numero, 1)
  const source = readFileSync(new URL("../../src/app/api/secretaria/turmas/[id]/pauta-grid/route.ts", import.meta.url), "utf8")
  assert.match(source, /maxLimit: rosterReadLimit/)
  assert.match(source, /orderRosterByStudentName\(/)
  assert.match(source, /status: 413/)
})
