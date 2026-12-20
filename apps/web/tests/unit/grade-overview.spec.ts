import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gradeActivityQuery, legacyTeacherOfferingIds, gradeOfferingOptions, gradeLaunchProgress, gradeNamePattern, gradeOverviewParams, parseGradeOverview } from '../../src/lib/academico/grade-overview';

const turma = '00000000-0000-4000-a000-000000000003';
const disciplina = '00000000-0000-4000-a000-000000000004';
const avaliacao = '00000000-0000-4000-a000-000000000005';

test('search and all filter selections round trip through next/previous page URLs', () => {
  const scope = parseGradeOverview({ q: '  Ana da Conceição  ', turma, disciplina, periodo: '2', avaliacao, page: '2' });
  const next = Object.fromEntries(gradeOverviewParams(scope, 3));
  assert.deepEqual(next, { q: 'Ana da Conceição', turma, disciplina, periodo: '2', avaliacao, page: '3' });
  assert.equal(parseGradeOverview(next).page, 3);
  assert.equal(gradeOverviewParams(scope, 1).has('page'), false);
});

test('query validation drops malformed scope and ambiguous arrays; assessment requires a class', () => {
  const scope = parseGradeOverview({ q: ['Ana','Bruno'], turma: 'bad', disciplina: [disciplina], periodo: '4', avaliacao, page: '-10', pageSize: '400' });
  assert.deepEqual(scope, { q: '', ano: undefined, classe: undefined, turma: undefined, disciplina: undefined, professor: undefined, periodo: undefined,
    avaliacao: undefined, orderBy: 'recentes', dir: 'desc', page: 1, pageSize: 100 });
  assert.equal(parseGradeOverview({q: ' *  * '}).q, '');
  assert.equal(gradeNamePattern('Ana_%*'), String.raw`%Ana\_\%%`);
});

test('counts zero as launched, separate from exempt, null or absent grades', () => {
  const notes = (valor: number | null, is_isento = false) => ({ notas: [{ valor, is_isento }] });
  assert.deepEqual(gradeLaunchProgress([notes(0), notes(10), notes(null, true), notes(null), { notas: [] }]), {
    recorded: 2, exempt: 1, pending: 2,
  });
  assert.deepEqual(gradeLaunchProgress([]), {recorded: 0, exempt: 0, pending: 0});
});

test('consultation uses school-scoped relations and applies filters before database pagination', () => {
  const source = readFileSync(new URL('../../src/components/academico/GradeOverview.tsx', import.meta.url), 'utf8');
  const pageQuery = source.slice(source.indexOf("let notes = db.from('notas')"), source.indexOf('const loadError'));
  assert.match(pageQuery, /\.eq\('escola_id', escola\)\.eq\('matriculas\.escola_id', escola\)/);
  assert.match(pageQuery, /\.eq\('avaliacoes\.escola_id', escola\)/);
  assert.match(pageQuery, /if \(q\) notes = notes\.ilike\('matriculas\.alunos\.nome', gradeNamePattern\(q\)\)/);
  assert.match(pageQuery, /if \(disciplina\) notes = notes\.eq\('avaliacoes\.turma_disciplinas\.curso_matriz\.disciplina_id', disciplina\)/);
  assert.match(pageQuery, /if \(periodo\) notes = notes\.eq\('avaliacoes\.trimestre', periodo\)/);
  assert.match(pageQuery, /\.range\(\(page - 1\) \* pageSize, page \* pageSize\)/);
  assert.doesNotMatch(source, /\.insert\(|\.update\(|\.upsert\(|\.delete\(/);
});

test('both portals keep scoped notification URLs on the existing report', () => {
  for (const portal of ['admin', 'operacoes']) {
    const source = readFileSync(new URL(`../../src/app/escola/[id]/(portal)/${portal}/notas/page.tsx`, import.meta.url), 'utf8');
    assert.match(source, /search\.turma_id !== undefined \|\| search\.avaliacao_id !== undefined \|\| search\.trimestre !== undefined/);
    assert.ok(source.includes(`<ActivityPautaPreview escolaParam={id} search={search} portalBase="${portal}" />`));
    assert.ok(source.includes(`<GradeOverview escolaParam={id} search={search} portalBase="${portal}" />`));
  }
});

test('Direction menu exposes consultation in Académico only inside its verified school context', () => {
  const nav = readFileSync(new URL('../../src/lib/sidebarNav.ts', import.meta.url), 'utf8');
  const shell = readFileSync(new URL('../../src/components/layout/klasse/AppShell.tsx', import.meta.url), 'utf8');
  assert.match(nav, /academicWorkspaceHref\("\[escolaId\]", "notas"\), label: "Gestão de Notas", requiresDirectionScope: true/);
  assert.match(shell, /showDirectionLinks = preservesDirectionContext\(safePathname, directionScope, presentationActor\)/);
  assert.match(shell, /!child.requiresDirectionScope \|\| showDirectionLinks/);
});

test('launched grades open the consultation with the assessment and not the PDF', () => {
  const params = gradeActivityQuery({ turma_id: turma, trimestre: 2, avaliacao_id: avaliacao, pauta: 'oficial' });
  assert.ok(params);
  assert.deepEqual(Object.fromEntries(params), { turma, periodo: '2', avaliacao });
  assert.equal(gradeActivityQuery({ turma_id: '../other' }), null);
  const feed = readFileSync(new URL('../../src/components/layout/escola-admin/OperationalFeedSection.tsx', import.meta.url), 'utf8');
  assert.match(feed, /item.event_type === "NOTA_LANCADA_BATCH"[\s\S]*?gradeActivityQuery\(payload\)[\s\S]*?"Ver notas lançadas"/);
  assert.match(feed, /item.event_type === "PAUTA_FECHADA"[\s\S]*?officialPautaQuery\(payload\)/);
});

test('teacher filter preserves school scope, exact legacy class/subject and order before pagination', () => {
  const prof = '00000000-0000-4000-a000-000000000009';
  const filters = parseGradeOverview({ turma, disciplina, professor: prof, q: 'Ana' });
  assert.equal(gradeOverviewParams(filters, 2).get('professor'), prof);
  assert.equal(parseGradeOverview({ professor: 'bad' }).professor, undefined);
  assert.deepEqual(legacyTeacherOfferingIds([{ turma_id: turma, disciplina_id: disciplina }], [
    { id: avaliacao, turma_id: turma, disciplina_id: disciplina },
    { id: prof, turma_id: turma, disciplina_id: prof },
    { id: disciplina, turma_id: disciplina, disciplina_id: disciplina },
  ]), [avaliacao]);
  const view = readFileSync(new URL('../../src/components/academico/GradeOverview.tsx', import.meta.url), 'utf8');
  assert.match(view, /from\('turma_disciplinas_professores'\)[\s\S]{0,300}eq\('escola_id', escola\)\.eq\('turmas.escola_id', escola\)/);
  assert.match(view, /if \(professor\) notes = [\s\S]*?referencedTable: 'avaliacoes.turma_disciplinas'[\s\S]*?range\(\(page - 1\)/);
});

test('academic year and canonical class round trip; class and year apply before pagination', () => {
  const classe = '00000000-0000-4000-a000-000000000008';
  const scope = parseGradeOverview({ ano: '2026', classe, turma, disciplina });
  assert.deepEqual(Object.fromEntries(gradeOverviewParams(scope)), { ano: '2026', classe, turma, disciplina });
  assert.equal(parseGradeOverview({ ano: '2026/27', classe: 'bad' }).ano, undefined);
  assert.equal(parseGradeOverview({ classe: 'bad' }).classe, undefined);
  const view = readFileSync(new URL('../../src/components/academico/GradeOverview.tsx', import.meta.url), 'utf8');
  assert.match(view, /notes\.eq\('matriculas.turmas.classe_id', classe\)[\s\S]*?eq\('avaliacoes.turma_disciplinas.turmas.classe_id', classe\)/);
  assert.match(view, /notes\.eq\('matriculas.turmas.ano_letivo', ano\)[\s\S]*?eq\('avaliacoes.ano_letivo', ano\)/);
});

test('teacher options follow scoped offerings; direct owner wins over legacy and unknown stays unassigned', () => {
  const other = '00000000-0000-4000-a000-000000000010';
  const prof = '00000000-0000-4000-a000-000000000009';
  const offered = [
    { id: avaliacao, turma_id: turma, disciplina_id: disciplina, professor_id: null },
    { id: other, turma_id: turma, disciplina_id: other, professor_id: other },
    { id: prof, turma_id: other, disciplina_id: other, professor_id: null },
  ];
  const links = [
    { turma_id: turma, disciplina_id: disciplina, professor_id: prof },
    { turma_id: turma, disciplina_id: other, professor_id: prof },
    { turma_id: other, disciplina_id: disciplina, professor_id: other },
  ];
  const options = gradeOfferingOptions(offered, links, disciplina, prof);
  assert.deepEqual([...options.disciplines], [disciplina, other]);
  assert.deepEqual([...options.teachers], [prof]);
  assert.deepEqual(options.legacyIds, [avaliacao]);
  assert.deepEqual([...gradeOfferingOptions(offered, links, other, prof).teachers], [other]);
  assert.deepEqual(gradeOfferingOptions(offered, links, other, prof).legacyIds, []);
  assert.equal(gradeOfferingOptions([], links).teachers.size, 0);
});
