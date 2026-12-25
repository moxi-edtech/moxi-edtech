// Contrato das leituras. A soma do dia está em supabase/ops/tests/financeiro_caixa_dia.sql.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8');
const rotas = ['dashboard/resumo', 'dashboard/saldo-consolidado', 'inadimplencia/top', 'pagamentos/recentes'].map((p) => src(`app/api/financeiro/${p}/route.ts`));
const painel = src('app/escola/[id]/(portal)/financeiro/page.tsx');

test('indicadores não descarregam movimentos nem propinas para somar', () => {
  for (const rota of rotas) {
    assert.doesNotMatch(rota, /from\("(financeiro_ledger|mensalidades|matriculas|pagamentos)"\)/);
    assert.match(rota, /acessoLeituraFinanceira\(request\)/);
  }
  assert.doesNotMatch(painel, /pagamentosRecentes\.reduce|atrasos\.length \|\| null/);
});

test('falha de leitura nunca vira zero', () => {
  assert.doesNotMatch(painel, /fallback/);
  assert.match(painel, /n == null \? INDISPONIVEL/);
  assert.doesNotMatch(src('app/api/financeiro/relatorios/pagamentos-status/route.ts'), /retornado vazio/);
});

test('atrasos contam alunos e não a lista curta; pendentes não são descontos', () => {
  assert.match(painel, /badge: resumo\?\.alunos_inadimplentes/);
  assert.doesNotMatch(painel, /Descontos \/ Pendências/);
  const radar = src('app/financeiro/_components/RadarInadimplenciaActive.tsx');
  assert.match(radar, /\/api\/financeiro\/dashboard\/resumo/);
  assert.doesNotMatch(radar, /dados\.reduce/);
});
