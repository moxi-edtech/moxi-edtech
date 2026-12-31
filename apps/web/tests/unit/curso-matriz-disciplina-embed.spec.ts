import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { test } from "node:test"

// curso_matriz has two FKs to disciplinas_catalogo (disciplina_id and
// avaliacao_disciplina_id). Without an explicit FK, PostgREST rejects the
// whole read with PGRST201 and pautas/boletins cannot be produced.
const AMBIGUOUS = [
  /curso_matriz(?:![a-z_]+)*\s*\((?:[^()"'`]|\([^()]*\))*\bdisciplinas_catalogo(?:!inner|!left)?\s*\(/,
  /\.from\(\s*["'`]curso_matriz["'`]\s*\)\s*\.select\(\s*["'`][^"'`]*\bdisciplinas_catalogo(?:!inner|!left)?\s*\(/,
]
const root = fileURLToPath(new URL("../../src", import.meta.url))

test("the guard recognises ambiguous embeds and accepts the exact FK", () => {
  const ambiguous = (source: string) => AMBIGUOUS.some((pattern) => pattern.test(source))
  assert.ok(ambiguous(`"id, curso_matriz(id, disciplinas_catalogo(id, nome))"`))
  assert.ok(ambiguous(`.from('curso_matriz').select('id, disciplina:disciplinas_catalogo(id)')`))
  assert.ok(!ambiguous(`"curso_matriz(id, disciplinas_catalogo!curso_matriz_disciplina_id_fkey(id))"`))
})

test("every curso_matriz read names the FK used for the subject", () => {
  const offenders = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.tsx?$/.test(path))
    .filter((path) => {
      const source = readFileSync(join(root, path), "utf8")
      return AMBIGUOUS.some((pattern) => pattern.test(source))
    })
  assert.deepEqual(offenders, [])
})
