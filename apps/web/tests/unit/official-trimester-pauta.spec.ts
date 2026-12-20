import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { officialPautaQuery, officialPautaState, parseOfficialPautaScope } from '../../src/lib/academico/official-trimester-pauta';

const turma = '00000000-0000-4000-8000-000000000001';
const avaliacao = '00000000-0000-4000-8000-000000000002';
const periodo = '00000000-0000-4000-8000-000000000003';
const escola = '00000000-0000-4000-8000-000000000004';
const source = (name: string) => readFileSync(new URL('../../src/' + name, import.meta.url), 'utf8');

test('closed-pauta notification opens the official trimester, separate from launched grades', () => {
  const params = officialPautaQuery({ turma_id: turma, avaliacao_id: avaliacao, trimestre: 1 });
  assert.ok(params);
  const query = Object.fromEntries(params);
  assert.deepEqual(query, { pauta: 'oficial', turma_id: turma, avaliacao_id: avaliacao, trimestre: '1' });
  assert.equal(parseOfficialPautaScope(query)?.trimestre, 1);
  assert.match(source('components/layout/escola-admin/OperationalFeedSection.tsx'), /params = officialPautaQuery\(payload\)/);
  assert.match(source('components/academico/GradeOverview.tsx'), /pauta: 'oficial', turma_id: selectedTurma.id, trimestre: String\(selected.trimestre\)/);
});

test('old activity without scope does not guess the current trimester', () => {
  assert.equal(officialPautaQuery({ turma_id: turma }), null);
  assert.equal(officialPautaQuery({ turma_id: 'wrong', trimestre: 2 }), null);
  assert.equal(parseOfficialPautaScope({ turma_id: turma, trimestre: ['1', '2'] }), null);
  assert.equal(parseOfficialPautaScope({ turma_id: turma, periodo_letivo_id: 'wrong', trimestre: '1' }), null);
  assert.equal(parseOfficialPautaScope({ turma_id: turma, avaliacao_id: avaliacao })?.avaliacaoId, avaliacao);
  assert.equal(parseOfficialPautaScope({ turma_id: turma, periodo_letivo_id: periodo })?.periodId, periodo);
});

test('only a successfully published PDF within the school scope is available', () => {
  const path = `${escola}/${turma}/${periodo}/pauta_geral.pdf`;
  assert.equal(officialPautaState(null, escola), 'unpublished');
  assert.equal(officialPautaState({ status: 'PROCESSING', pdf_path: path }, escola), 'processing');
  assert.equal(officialPautaState({ status: 'FAILED', pdf_path: path }, escola), 'failed');
  assert.equal(officialPautaState({ status: 'SUCCESS', pdf_path: path }, escola), 'published');
  for (const pdf_path of ['', 'different/pauta.pdf', `${escola}/../pauta.pdf`, `${escola}/%2f.pdf`]) {
    assert.equal(officialPautaState({ status: 'SUCCESS', pdf_path }, escola), 'unavailable');
  }
});

test('official view is read-only and uses the exact school, class, year and period', () => {
  const view = source('components/academico/OfficialTrimesterPauta.tsx');
  assert.match(view, /guard\.requireRoleInSchool/);
  assert.match(view, /eq\('turma_disciplinas\.escola_id', escola\)\.eq\('turma_disciplinas\.turma_id', turma\.id\)/);
  assert.match(view, /eq\('ano_letivo_id', turma\.session_id\)/);
  assert.match(view, /eq\('escola_id', escola\)\.eq\('turma_id', turma\.id\)\s*\.eq\('periodo_letivo_id', period\.id\)\.eq\('tipo', 'trimestral'\)/);
  assert.match(view, /schoolDocumentUrl\('pautas_oficiais_fechadas', publication\.pdf_path\)/);
  assert.doesNotMatch(view,/createSignedUrl/);
  assert.doesNotMatch(view, /\.insert\(|\.update\(|\.upload\(|\.rpc\(|supabaseServerRole|publishClassPauta/);
  for (const portal of ['admin', 'operacoes']) {
    const route = source(`app/escola/[id]/(portal)/${portal}/notas/page.tsx`);
    assert.match(route, /search\.pauta === 'oficial'\) return <OfficialTrimesterPauta/);
    assert.ok(route.indexOf('return <OfficialTrimesterPauta') < route.indexOf('return <ActivityPautaPreview'));
  }
});

test('return from the official PDF loads a clean consultation URL with class and trimester', () => {
  const view = source('components/academico/OfficialTrimesterPauta.tsx');
  assert.match(view, /new URLSearchParams\(\{ turma: context.turma \}\)/);
  assert.match(view, /params.set\('periodo', String\(context.term\)\)/);
  assert.match(view, /<a href=\{back\} className=\{action\}>Voltar à Gestão de Notas<\/a>/);
  assert.doesNotMatch(view, /params.set\('pauta'/);
});
