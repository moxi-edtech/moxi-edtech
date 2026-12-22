// Contrato das rotas. O comportamento SQL está em supabase/ops/tests/financeiro_conciliacao_fluxo_caixa.sql.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resumirFluxoCaixa } from '../../src/lib/financeiro/fluxo-caixa.ts';

const read = (p) => readFileSync(new URL(`../../src/app/api/financeiro/${p}/route.ts`, import.meta.url), 'utf8');

test('conciliação não envia o actor e não trata recusa como sucesso', () => {
  const route = read('conciliacao/confirmar');
  assert.doesNotMatch(route, /p_user_id/);
  assert.match(route, /if \(result\.ok !== true\)/);
});

test('relatórios não lêem débitos do ledger como despesas', () => {
  for (const p of ['relatorios/resumo', 'relatorios/despesas', 'relatorios/escolar/full']) {
    assert.doesNotMatch(read(p), /from\("financeiro_ledger"\)|"saida"|vw_financeiro_kpis_geral/, p);
  }
});

test('resumo de caixa usa o saldo do primeiro mês, sem depender da ordem', () => {
  const r = resumirFluxoCaixa([
    { mes_ref: '2026-11-01', saldo_anterior: 21000, entradas_total: 0, saidas_total: '3000' },
    { mes_ref: '2026-10-01', saldo_anterior: 1000, entradas_total: 20000, saidas_total: 0 },
  ]);
  assert.deepEqual(r, { entradasTotal: 20000, estornosTotal: 3000, saldoAnterior: 1000, saldoPeriodo: 17000, saldoAcumulado: 18000 });
});

test('todos os relatórios financeiros exigem cargo', () => {
  const dir = new URL('../../src/app/api/financeiro/relatorios/', import.meta.url);
  const rotas = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('route.ts'));
  assert.ok(rotas.length >= 13);
  for (const rota of rotas) {
    const src = readFileSync(new URL(rota, dir), 'utf8');
    assert.match(src, /await requireRoleInSchool\(/, rota);
    assert.match(src, /if \(roleError\) return roleError;/, rota);
  }
});
