// O comportamento por papel está em supabase/ops/tests/devedores_por_papel.sql.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('a rota de devedores verifica o papel antes de ler', () => {
  const rota = readFileSync(new URL('../../src/app/api/escolas/[id]/admin/financeiro/inadimplencia-top/route.ts', import.meta.url), 'utf8');
  assert.match(rota, /K12_RELATORIOS_FINANCEIROS_ROLE_GROUP/);
  assert.ok(rota.indexOf('if (roleError) return roleError;') > 0);
  assert.ok(rota.indexOf('if (roleError) return roleError;') < rota.indexOf('await readInadimplenciaTop('));
});
