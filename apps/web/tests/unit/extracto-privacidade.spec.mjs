import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// O comportamento das políticas está em supabase/ops/tests/extracto_bancario_rls.sql.
for (const [rota, acesso] of [['transacoes', ".from('financeiro_transacoes_importadas')"], ['matching', ".rpc('conciliar_transacoes_auto_match'"]]) {
  test(`${rota} exige cargo antes de tocar no extracto`, () => {
    const src = readFileSync(new URL(`../../src/app/api/financeiro/conciliacao/${rota}/route.ts`, import.meta.url), 'utf8');
    const guarda = src.indexOf('if (roleError) return roleError;');
    assert.ok(guarda > 0 && guarda < src.indexOf(acesso));
  });
}
