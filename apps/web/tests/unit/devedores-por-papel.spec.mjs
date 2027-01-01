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

test('as rotas da carteira, das cobranças e das turmas verificam o papel antes de ler', () => {
  for (const [rota, leitura] of [
    ['financeiro/carteira', 'vw_financeiro_carteira_alunos'],
    ['financeiro/cobrancas/resumo', 'vw_financeiro_cobrancas_diario'],
    ['escolas/[id]/admin/turmas/financeiro', 'vw_financeiro_propinas_por_turma'],
  ]) {
    const fonte = readFileSync(new URL(`../../src/app/api/${rota}/route.ts`, import.meta.url), 'utf8');
    const recusa = fonte.indexOf('if (roleError) return roleError;');
    assert.ok(recusa > 0 && recusa < fonte.indexOf(leitura), rota);
  }
});
