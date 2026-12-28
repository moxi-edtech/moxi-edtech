import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const route = readFileSync(
  fileURLToPath(new URL('../../src/app/api/escolas/[id]/turmas/[turmaId]/delete/route.ts', import.meta.url)),
  'utf8',
)
const candidate=readFileSync(new URL('../../../../supabase/ops/candidates/pedagogical_class_organization_20261227.sql',import.meta.url),'utf8');
const archive=candidate.slice(candidate.indexOf('CREATE FUNCTION public.klasse_archive_class_v1'),candidate.indexOf('REVOKE ALL ON FUNCTION public.klasse_archive_class_v1'));
const marketplace = readFileSync(
  fileURLToPath(new URL('../../src/components/escola/settings/StructureMarketplace.tsx', import.meta.url)),
  'utf8',
)

test('debug RPC endpoint is not deployed', () => {
  assert.equal(
    existsSync(resolve(fileURLToPath(new URL('../../src/app/api', import.meta.url)), 'teste-rpc/route.ts')),
    false,
  )
})

test('legacy turma DELETE archives instead of cascading academic records', () => {
  assert.match(route, /export async function DELETE\(/)
  assert.match(route, /rpc\('klasse_archive_class_v1'/)
  assert.match(archive, /UPDATE public\.turmas SET status_validacao='arquivado'/)
  assert.doesNotMatch(route, /\.delete\(|createAdminClient|SUPABASE_SERVICE_ROLE_KEY|getSupabaseAdmin/)
  assert.match(archive, /INSERT INTO public\.audit_logs/)
})

test('archive requires authenticated, tenant-scoped management authorization', () => {
  const session = route.indexOf('supabase.auth.getUser()')
  const tenant = route.indexOf('resolveEscolaIdForUser(')
  const permission = route.indexOf('authorizeTurmasManage(')
  const change = route.indexOf("rpc('klasse_archive_class_v1'")

  assert.ok(session !== -1 && session < tenant)
  assert.ok(tenant < permission && permission < change)
  assert.match(route, /p_school:escolaId,p_turma:turmaId/)
  assert.match(archive, /WHERE id=p_turma AND escola_id=p_school FOR UPDATE/)
  assert.match(archive, /allowed_turma/)
})

test('archive fails closed on enrollment lookup errors and linked enrollments', () => {
  assert.match(archive, /IF EXISTS\(SELECT 1 FROM public\.matriculas m WHERE m\.escola_id=p_school AND m\.turma_id=t\.id\)/)
  assert.match(archive, /ERRCODE='23514'/)
  assert.ok(archive.indexOf('FROM public.matriculas') < archive.indexOf('UPDATE public.turmas'))
  assert.match(route, /code==='23514'/)
  assert.doesNotMatch(route, /\.from\('matriculas'\)/)
})

test('interface labels the operation as archiving, not permanent deletion', () => {
  assert.match(marketplace, /Arquivar turmas excedentes/)
  assert.match(marketplace, /Arquivar selecionadas/)
  assert.match(marketplace, /arquivada\(s\)/)
})


test('additive pedagogical generation is explicit and preserves the installed generator body', () => {
  const generateRoute=readFileSync(new URL('../../src/app/api/escola/[id]/admin/turmas/generate/route.ts',import.meta.url),'utf8')
  assert.match(generateRoute,/pedagogical \? \{ appendNew: true \} : \{\}/)
  const patch=candidate.slice(candidate.indexOf('DO $generation$'))
  assert.match(patch,/pg_get_functiondef\('public\.gerar_turmas_from_curriculo/)
  assert.match(patch,/CLASS_GENERATION_BASELINE_CHANGED/)
  assert.match(patch,/1acdf45d0677252bc8461ccf1e979703/)
  assert.match(patch,/be8216a9b789be915ac54d301fba9ad6/)
  assert.match(patch,/IF v_dp AND p_generation_params->>'appendNew'='true'/)
  assert.match(patch,/unnest\(letters\) WITH ORDINALITY/)
  assert.match(patch,/t\.turma_codigo=v_course_code/)
  assert.match(patch,/t\.turma_code=v_course_code/)
  assert.match(patch,/EXECUTE v_sql/)
})
