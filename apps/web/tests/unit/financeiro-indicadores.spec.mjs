// Contrato das leituras de atrasos e saldos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const url = (p) => new URL(`../../src/${p}`, import.meta.url);
const src = (p) => readFileSync(url(p), 'utf8');

test('os indicadores têm uma só fonte: as rotas antigas do painel não voltam', () => {
  for (const rota of ['dashboard/resumo', 'inadimplencia/top', 'pagamentos/recentes']) {
    assert.equal(existsSync(url(`app/api/financeiro/${rota}/route.ts`)), false, rota);
  }
  const saldo = src('app/api/financeiro/dashboard/saldo-consolidado/route.ts');
  assert.match(saldo, /acessoLeituraFinanceira\(request\)/);
  assert.doesNotMatch(saldo, /from\("(financeiro_ledger|mensalidades|matriculas|pagamentos)"\)/);
});

test('falha de leitura nunca vira lista vazia', () => {
  assert.doesNotMatch(src('app/api/financeiro/relatorios/pagamentos-status/route.ts'), /retornado vazio/);
  const radar = src('app/api/financeiro/radar/route.ts');
  assert.match(radar, /if \(roleError\) return roleError;/);
  assert.match(radar, /if \(devedoresError\) throw devedoresError;/);
});

test('avisos de cobrança chegam a todos os alunos em atraso, por páginas de 50', () => {
  const rota = src('app/api/financeiro/radar/route.ts');
  assert.match(rota, /const ALUNOS_POR_PAGINA = 50;/);
  assert.match(rota, /count: "exact"/);
  assert.match(rota, /\.order\("valor_em_atraso", \{ ascending: false \}\)\s*\.order\("aluno_id"\)\s*\.range\(/);
  assert.match(rota, /limparPesquisa\(searchParams\.get\("q"\)\)/);
  const ecra = src('app/financeiro/_components/RadarInadimplenciaActive.tsx');
  assert.match(ecra, /buscarMais\(\{ q: termo \}/);
  assert.match(ecra, /Ver mais/);
});
