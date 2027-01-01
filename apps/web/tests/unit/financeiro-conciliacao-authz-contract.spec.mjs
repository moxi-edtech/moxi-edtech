// Contrato das rotas. O comportamento SQL está em supabase/ops/tests/financeiro_conciliacao_fluxo_caixa.sql.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../../src/app/api/financeiro/${p}/route.ts`, import.meta.url), 'utf8');

test('conciliação não envia o actor e não trata recusa como sucesso', () => {
  const route = read('conciliacao/confirmar');
  assert.doesNotMatch(route, /p_user_id/);
  assert.match(route, /if \(result\.ok !== true\)/);
});

test('todos os relatórios financeiros exigem cargo', () => {
  const dir = new URL('../../src/app/api/financeiro/relatorios/', import.meta.url);
  const rotas = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('route.ts'));
  assert.ok(rotas.length >= 5);
  for (const rota of rotas) {
    const src = readFileSync(new URL(rota, dir), 'utf8');
    assert.match(src, /await requireRoleInSchool\(/, rota);
    assert.match(src, /if \(roleError\) return roleError;/, rota);
  }
});
