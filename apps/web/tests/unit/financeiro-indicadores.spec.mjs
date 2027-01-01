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

test('um só ecrã de Cobranças e um só relatório de propinas', () => {
  const portal = 'app/escola/[id]/(portal)/';
  for (const antigo of [
    `${portal}financeiro/radar`, `${portal}operacoes/radar`, `${portal}secretaria/(portal-secretaria)/radar`,
    `${portal}financeiro/relatorios/propinas`, `${portal}financeiro/relatorios/fluxo-caixa`, `${portal}financeiro/relatorios/pagamentos-status`,
    'app/api/financeiro/cobrancas/resumo', 'app/api/financeiro/cobrancas/templates', 'app/api/financeiro/radar/route.ts',
  ]) assert.equal(existsSync(url(antigo)), false, antigo);
  const config = readFileSync(new URL('../../next.config.ts', import.meta.url), 'utf8');
  assert.match(config, /source: "\/escola\/:id\/financeiro\/radar", destination: "\/escola\/:id\/financeiro\/cobrancas"/);
  assert.match(config, /source: "\/escola\/:id\/secretaria\/radar", destination: "\/escola\/:id\/secretaria\/propinas"/);
  assert.doesNotMatch(src('lib/sidebarNav.ts'), /\/(financeiro|operacoes|secretaria)\/radar/);
});

test('avisar vários usa o envio que chega ao encarregado', () => {
  const modal = src('components/financeiro/AvisarVariosModal.tsx');
  assert.match(modal, /comunicacao\/whatsapp\/bulk/);
  assert.match(modal, /skippedInvalidPhone/);
  const campanha = src('app/api/financeiro/cobrancas/campanhas/nova/route.ts');
  assert.match(campanha, /canal: z\.literal\('sms'\)/);
  assert.doesNotMatch(campanha, /\.insert\(/);
  assert.doesNotMatch(src('app/escola/[id]/(portal)/financeiro/turmas-alunos/page.tsx'), /whatsapp/i);
});

test('a carteira mostra dívidas de anos anteriores e a situação vem da mesma fonte', () => {
  const sql = readFileSync(new URL('../../../../supabase/migrations/20280326000860_carteira_por_ano_letivo.sql', import.meta.url), 'utf8');
  assert.match(sql, /PARTITION BY m\.escola_id, m\.aluno_id, m\.ano_letivo/);
  assert.match(sql, /matricula\.activa OR COALESCE\(carteira\.valor_em_atraso, 0\) > 0/);
  assert.match(sql, /public\.pode_consultar_financeiro\(eu\.escola_id\)/);
  assert.match(sql, /REVOKE ALL ON public\.vw_financeiro_carteira_alunos FROM PUBLIC, anon/);
  const rota = src('app/api/financeiro/carteira/route.ts');
  assert.match(rota, /query\.eq\("situacao", situacao\)/);
  assert.match(rota, /query\.eq\("ano_letivo", academicYear\)/);
  assert.doesNotMatch(rota, /financeiro_cobranca_cases/);
  assert.match(rota, /limparPesquisa\(searchParams\.get\("q"\)\)/);
});
