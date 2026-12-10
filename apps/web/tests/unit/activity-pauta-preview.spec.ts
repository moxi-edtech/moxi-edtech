import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describeActivityPautaGrade, formatActivityPautaMark, parseActivityPautaScope } from '../../src/lib/academico/activity-pauta-preview';

const turma = '10000000-0000-4000-8000-000000000001';
const assessment = '10000000-0000-4000-8000-000000000002';
test('the notification preview preserves exact class, assessment, period and pagination', () => {
  assert.deepEqual(parseActivityPautaScope({ turma_id: turma, avaliacao_id: assessment, trimestre: '2', pagina: '3' }),
    { turmaId: turma, avaliacaoId: assessment, trimestre: 2, page: 3 });
  assert.equal(parseActivityPautaScope({ avaliacao_id: assessment }), null);
  assert.equal(parseActivityPautaScope({ turma_id: turma, avaliacao_id: 'not-an-id' }), null);
  assert.equal(parseActivityPautaScope({ turma_id: turma, trimestre: ['1', '2'] }), null);
  assert.equal(parseActivityPautaScope({ turma_id: turma, trimestre: '4' }), null);
});

test('raw primary and secondary grades use the assessment maximum and applicable canonical scale', () => {
  assert.equal(describeActivityPautaGrade({ valor: 5 }, 10, 'quantitativa_primario').label, 'Atingiu o mínimo');
  assert.equal(describeActivityPautaGrade({ valor: 4.9 }, 10, 'quantitativa_primario').label, 'Abaixo do mínimo');
  assert.equal(describeActivityPautaGrade({ valor: 9 }, 20, 'quantitativa_secundario').label, 'Abaixo do mínimo');
  assert.equal(describeActivityPautaGrade({ valor: 10 }, 20, 'quantitativa_secundario').label, 'Atingiu o mínimo');
  assert.equal(describeActivityPautaGrade({ valor: 2 }, 5, 'quantitativa_secundario').label, 'Registada');
  assert.equal(describeActivityPautaGrade({ valor: 7 }, 10, 'qualitativa').label, 'Registada');
  assert.equal(formatActivityPautaMark({ valor: 7.5 }, 10), '7,5 / 10');
  assert.equal(formatActivityPautaMark({ valor: 3 }, 5), '3 / 5');
});

test('pending and exemptions are neutral and never render a fabricated zero', () => {
  assert.equal(describeActivityPautaGrade({ valor: null }, 20, 'quantitativa_secundario').label, 'Por lançar');
  assert.equal(describeActivityPautaGrade({ valor: 0, is_isento: true }, 20, 'quantitativa_secundario').label, 'Isento');
  assert.equal(formatActivityPautaMark({ valor: null }, 20), '—');
  assert.equal(formatActivityPautaMark({ valor: 0, is_isento: true }, 20), '—');
  assert.equal(formatActivityPautaMark({ valor: 0 }, 20), '0 / 20');
});

test('both actual page entry points read through role, tenant, class and assessment fences', () => {
  const read = (path: string) => readFileSync(new URL('../../src/' + path, import.meta.url), 'utf8');
  const direction = read('app/escola/[id]/(portal)/operacoes/notas/page.tsx');
  const legacy = read('app/escola/[id]/(portal)/admin/notas/page.tsx');
  const preview = read('components/academico/ActivityPautaPreview.tsx');
  assert.match(direction, /<ActivityPautaPreview .*portalBase="operacoes"/);
  assert.match(legacy, /<ActivityPautaPreview .*portalBase="admin"/);
  assert.match(preview, /await guard\.requireRoleInSchool\([\s\S]*?K12_ADMIN_GESTAO_ROLE_GROUP/);
  assert.match(preview, /\.eq\('escola_id', escolaId\)\.eq\('turma_id', turmaId\)/);
  assert.match(preview, /assessmentQuery\.eq\('id', avaliacaoId\)/);
  assert.match(preview, /\.eq\('matriculas\.escola_id', escolaId\)\.eq\('matriculas\.turma_id', turmaId\)/);
  assert.match(preview, /\.eq\('avaliacao_id', selected\.id\)\.in\('matricula_id',/);
  assert.doesNotMatch(preview, /\.insert\(|\.update\(|\.delete\(|Aprovado|Recuperação/);
});

test('the school consultation uses a compact reading layout without misleading grade results or write CTAs', () => {
  const read = (path: string) => readFileSync(new URL('../../src/' + path, import.meta.url), 'utf8');
  const list = read('app/escola/[id]/(portal)/admin/notas/page.tsx');
  const preview = read('components/academico/ActivityPautaPreview.tsx');
  assert.match(list, /formatActivityPautaMark\(.+assessment\?\.nota_max/);
  assert.match(list, /new URLSearchParams\(\{ turma_id: nota\.turma_id, avaliacao_id: assessment\.id \}\)/);
  assert.doesNotMatch(list, /Lançar Notas|Média Geral|Aprovado|Recuperação|text-moxinexa/);
  assert.match(preview, /Cotação:[\s\S]+text-right[\s\S]+status\.tone/);
  assert.match(preview, /text-xs text-muted-foreground.*status\.label/);
  assert.doesNotMatch(preview, /overflow-x-auto|bg-(emerald|amber|rose)-/);
});
