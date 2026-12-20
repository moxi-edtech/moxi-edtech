import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { PAPEIS_ESCOLA_VALIDOS } from '../../src/lib/roles'

// Sincronização P0: o catálogo de papéis replicado no SQL de observabilidade
// deve ser subconjunto da autoridade TypeScript (PAPEIS_ESCOLA_VALIDOS).
// Excepções explícitas e documentadas: aliases SQL que não são papéis persistidos.
const SQL_ALIASES_ALLOWED = new Set(['admin_secretario'])
const NON_STAFF_ROLES = new Set(['aluno', 'formando', 'encarregado'])

const here = path.dirname(fileURLToPath(import.meta.url))
const migration = path.resolve(
  here,
  '../../../../supabase/migrations/20280325000004_super_admin_school_observability_p0_semantics.sql',
)

function sqlStaffRoles(): Array<{ tenant: string; papel: string }> {
  const sql = readFileSync(migration, 'utf8')
  const fn = sql.slice(sql.indexOf('school_observability_staff_roles()'))
  const block = fn.slice(0, fn.indexOf('$$;'))
  const rows = [...block.matchAll(/\('(\w+)'::text,\s*'(\w+)'::text\)/g)]
  return rows.map((m) => ({ tenant: m[1], papel: m[2] }))
}

test('catálogo SQL de staff existe e não está vazio', () => {
  const rows = sqlStaffRoles()
  assert.ok(rows.length > 0, 'nenhum papel encontrado na função SQL')
  assert.ok(rows.some((r) => r.tenant === 'k12'))
  assert.ok(rows.some((r) => r.tenant === 'formacao'))
})

test('todo papel SQL de staff existe na autoridade TypeScript ou é alias documentado', () => {
  const authority = new Set<string>(PAPEIS_ESCOLA_VALIDOS)
  const missing = sqlStaffRoles()
    .map((r) => r.papel)
    .filter((p) => !authority.has(p) && !SQL_ALIASES_ALLOWED.has(p))
  assert.deepEqual([...new Set(missing)], [], `papéis SQL sem correspondência: ${missing.join(', ')}`)
})

test('o catálogo SQL nunca inclui papéis não-staff', () => {
  const offending = sqlStaffRoles().map((r) => r.papel).filter((p) => NON_STAFF_ROLES.has(p))
  assert.deepEqual(offending, [])
})
