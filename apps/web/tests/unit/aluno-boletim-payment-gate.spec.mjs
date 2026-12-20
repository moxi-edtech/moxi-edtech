import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const root = new URL('../../src/', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('todos os caminhos de visualização e emissão de notas usam a mesma autorização paga', () => {
  for (const path of [
    'app/api/aluno/boletim/route.ts',
    'app/api/aluno/minhas-notas/route.ts',
    'app/api/aluno/home/raa-status/route.ts',
    'app/api/aluno/boletim/pdf/route.ts',
    'app/api/aluno/dashboard/route.ts',
    'app/api/aluno/home/recent-grades/route.ts',
    'app/api/aluno/disciplinas/[disciplinaId]/notas/route.ts',
    'app/api/aluno/documentos/emitir/route.ts',
  ]) {
    assert.match(read(path), /checkBoletimAccess\(/, path);
  }
});

test('notas pagas são extraídas da fonte actual, não da vista materializada do boletim', () => {
  const source = read('lib/aluno/boletimNotas.ts');
  assert.match(source, /\.from\("notas"\)/);
  assert.match(source, /\.from\("turma_disciplinas"\)/);
  assert.doesNotMatch(read('app/api/aluno/boletim/route.ts'), /vw_boletim_por_matricula/);
  assert.doesNotMatch(read('app/api/aluno/boletim/pdf/route.ts'), /vw_boletim_por_matricula/);
  assert.match(read('lib/aluno/boletimAccess.ts'), /status === "settled"/);
  assert.match(read('lib/aluno/boletimAccess.ts'), /order.status === "granted"/);
});

test('o portal não duplica MAC e NPP nem apresenta notas como nota anual fictícia', () => {
  const source = read('components/aluno/tabs/TabNotas.tsx');
  assert.doesNotMatch(source, /<span>MAC:<\/span>/);
  assert.doesNotMatch(source, /<span>NPP:<\/span>/);
  assert.doesNotMatch(source, /Nota Final/);
  assert.match(read("components/aluno/academico/BoletimGradeGrid.tsx"), /grade\.nome/);
  assert.match(read("components/aluno/academico/BoletimGradeGrid.tsx"), /trimesterClassification\(subject, term\)/);
});

test('a secretaria confirma o pagamento no mesmo fluxo de recebimentos e alerta para disponibilização de notas', () => {
  const source = read('components/secretaria/PagamentosPendentesWindow.tsx');
  // The label is a UX contract, not the authorization mechanism.
  assert.match(source, /isBoletim \? "Confirmar e disponibilizar notas"/);
  assert.match(source, /onConfirm=\{\(\) => void confirmApproval\(\)\}/);
  assert.match(source, /onClick=\{onConfirm\}/);
  assert.match(source, /async function confirmApproval\(advance=false\)[\s\S]*?await handleAction\(pagamentoId, true\)/);
  assert.match(source, /const result = await validar\(pagamentoId, aprovado, mensagemSecretaria\);\s*if \(!result.ok\) \{[\s\S]*?return;\s*\}/);
  assert.match(source, /title: aprovado[\s\S]*?isBoletim \? "Boletim de notas liberado"/);
  const hook = read('hooks/usePagamentosPendentes.ts');
  assert.match(hook, /await validarPagamentoAction\(pagamentoId, aprovado, mensagemSecretaria \?\? undefined\)/);
  assert.match(hook, /if \(!decision.success\) \{[\s\S]*?return \{ ok: false,/);
  const action = read('features/financeiro/actions.ts').split('export async function validarPagamentoAction(')[1];
  assert.ok(action);
  assert.match(action, /await resolvePagamentoEscolaId\(supabase, pagamentoId\);\s*await requireFinanceiroAccess\(supabase, pagamentoEscolaId\);\s*const \{ data, error \} = await [^\n]*\.rpc\("validar_lote_pagamentos", \{\s*p_pagamento_id: pagamentoId,\s*p_aprovado: aprovado,/);
  assert.match(action, /if \(!result.ok\) \{\s*throw new Error/);
  const access = read('lib/aluno/boletimAccess.ts');
  assert.match(access, /client.rpc\("aluno_boletim_pago", \{/);
  assert.match(access, /granted: !error && data === true/);
  assert.match(read('components/aluno/tabs/TabDocumentos.tsx'), /Math\.min\(30_000 \* 2 \*\* failures, 300_000\)/);
  assert.match(read('components/aluno/tabs/TabNotas.tsx'), /isLiberado \? 120_000/);
  assert.match(read('components/aluno/tabs/TabNotas.tsx'), /document\.hidden/);
});
