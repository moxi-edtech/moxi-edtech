import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = existsSync(resolve(process.cwd(), 'apps/web'))
  ? process.cwd()
  : resolve(process.cwd(), '../..');
const source = (file: string) => readFileSync(resolve(root, file), 'utf8');

test('instalação delega ao orquestrador e não escreve vínculos a partir do cliente', () => {
  const src = source('apps/web/src/lib/academico/curriculum-apply.ts');
  const sql = source('supabase/migration_candidates/curriculum_template_first_atomic.sql');
  assert.match(src, /\.rpc\("curriculo_install_orchestrated"/);
  assert.match(src, /p_escola_id: escolaId/);
  assert.match(src, /p_ano_letivo_id: anoLetivoId/);
  assert.match(src, /p_generate_turmas: false/);
  assert.doesNotMatch(src, /\.(insert|upsert|update|delete)\(/);
  assert.match(sql, /cc\.ano_letivo_id = p_ano_letivo_id/);
  assert.match(sql, /c\.escola_id = v_escola_id/);
  assert.match(sql, /public\.gerar_turmas_from_curriculo\(/);
  assert.match(sql, /public\.curriculo_publish\(/);
});

test('onboarding não usa o ano civil para criar turmas ou matrizes sem ano canónico', () => {
  const route = source('apps/web/src/app/api/escolas/[id]/onboarding/curriculum/apply/route.ts');
  assert.match(route, /resolveEscolaIdForUser/);
  assert.match(route, /\.eq\("escola_id", resolvedEscolaId\)/);
  assert.match(route, /createCurriculo: true/);
  assert.match(route, /createTurmas: false/);
  assert.match(route, /anoLetivoId: year\.id/);
  assert.doesNotMatch(route, /new Date\(\)\.getFullYear/);
});

test('guard PostgreSQL protege todos os escritores, não apenas uma API', () => {
  const migration = source('supabase/migrations/20271118120000_guard_turma_assessment_identity_install.sql');
  assert.match(migration, /BEFORE INSERT OR UPDATE OF curso_matriz_id, avaliacao_disciplina_id/);
  assert.match(migration, /COALESCE\(cm\.avaliacao_disciplina_id, cm\.disciplina_id\)/);
  assert.match(migration, /v_disciplina_escola_id IS DISTINCT FROM NEW\.escola_id/);
  assert.match(migration, /turma_disciplinas_avaliacao_identidade_nn/);
  assert.doesNotMatch(migration, /SECURITY DEFINER|UPDATE public\.notas|DELETE FROM public\.notas/);
});
