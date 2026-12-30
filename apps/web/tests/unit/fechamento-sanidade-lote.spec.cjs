const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const src = path.resolve(__dirname, '../../src');

function loader(overrides = {}) {
  const cache = new Map();
  function load(filename) {
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} }; cache.set(filename, module);
    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    const localRequire = name => {
      if (Object.hasOwn(overrides, name)) return overrides[name];
      if (name === 'server-only') return {};
      if (name.startsWith('@/')) return load(path.join(src, name.slice(2)) + '.ts');
      if (name.startsWith('.')) return load(path.resolve(path.dirname(filename), name) + '.ts');
      return require(name);
    };
    new Function('require', 'module', 'exports', code)(localRequire, module, module.exports);
    return module.exports;
  }
  return file => load(path.join(src, file));
}

const escolaId = 'escola-1';
const anoLetivoId = 'ano-1';
const periodoLetivoId = 'periodo-1';
// 30 classes x 30 active enrollments = 900, the reference school.
const turmas = Array.from({ length: 30 }, (_, i) => ({ id: `turma-${i}`, curso_id: 'curso-1', status_validacao: 'ativo' }));
const enrollments = turmas.flatMap(t => Array.from({ length: 30 }, (_, j) => ({
  id: `${t.id}-mat-${j}`, turma_id: t.id, aluno_id: `${t.id}-aluno-${j}`, status: 'ativo',
})));
// turma-0: no pauta; turma-1: pauta failed; others SUCCESS.
// Every 10th enrollment lacks grades; every 15th lacks frequency.
const pautas = turmas.slice(1).map(t => ({ id: `pauta-${t.id}`, turma_id: t.id, escola_id: escolaId, periodo_letivo_id: periodoLetivoId, tipo: 'trimestral', status: t.id === 'turma-1' ? 'FAILED' : 'SUCCESS' }));
const notas = enrollments.filter((_, i) => i % 10 !== 0).map(m => ({ matricula_id: m.id, turma_id: m.turma_id, escola_id: escolaId, trimestre: 1 }));
const freq = enrollments.filter((_, i) => i % 15 !== 0).map(m => ({ matricula_id: m.id, turma_id: m.turma_id, escola_id: escolaId, periodo_letivo_id: periodoLetivoId }));

function fakeSupabase(calls, { failTable = null } = {}) {
  const tables = {
    anos_letivos: [{ id: anoLetivoId, ano: 2025, escola_id: escolaId }],
    turmas: turmas.map(t => ({ ...t, escola_id: escolaId, session_id: anoLetivoId, ano_letivo_id: anoLetivoId })),
    historico_snapshot_locks: [],
    pautas_oficiais: pautas,
    vw_boletim_por_matricula: notas,
    frequencia_status_periodo: freq,
  };
  return {
    from(table) {
      calls.push(table);
      const filters = [];
      const query = {
        select() { return query; },
        eq(col, val) { filters.push(row => String(row[col]) === String(val)); return query; },
        in(col, vals) { const set = new Set(vals.map(String)); filters.push(row => set.has(String(row[col]))); return query; },
        limit() { return query; },
        range(from, to) {
          const rows = (tables[table] ?? []).filter(row => filters.every(f => f(row)));
          return Promise.resolve(table === failTable
            ? { data: null, error: { message: 'boom' }, count: null }
            : { data: rows.slice(from, to + 1), error: null, count: rows.length });
        },
        single() {
          const rows = (tables[table] ?? []).filter(row => filters.every(f => f(row)));
          return Promise.resolve({ data: rows[0] ?? null, error: null });
        },
        then(resolve, reject) {
          const rows = (tables[table] ?? []).filter(row => filters.every(f => f(row)));
          return Promise.resolve(table === failTable
            ? { data: null, error: { message: 'boom' }, count: null }
            : { data: rows, error: null, count: rows.length }).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

function engine() {
  return loader({
    '@/lib/academic-calendar/annual-med-profile-reader': { readAnnualMedCalendarProfiles: async () => ({}) },
    '@/lib/academico/grade-period-context': {
      effectiveGradeDeadline: () => null,
      gradePeriodState: () => 'locked',
    },
    '@/lib/secretaria/closure-enrollments.server': { readClosureEnrollments: async () => enrollments },
    '@/lib/academico/verify-canonical-periods-read': {
      CanonicalPeriodReadError: class extends Error {},
    },
    '@/lib/academico/read-verified-academic-trimesters': {
      readVerifiedAcademicTrimesters: async () => [],
      requireVerifiedTrimester: () => ({ id: periodoLetivoId, numero: 1 }),
    },
  })('app/api/secretaria/fechamento-academico/validacoes/engine.ts');
}

const params = supabase => ({
  supabase, escolaId, acao: 'fechar_trimestre', anoLetivoId, periodoLetivoId, strict: true,
});

test('sanidade em lote: 3 consultas por tabela em vez de 3 por turma, mesmo relatório', async () => {
  const calls = [];
  const report = await engine().executarValidacoesFechamento(params(fakeSupabase(calls)));

  // 900 enrollments chunked by 100 => 9 chunks per enrollment table, 1 pauta
  // query. The old per-class loop issued 90 sequential queries (3 x 30).
  assert.equal(calls.filter(t => t === 'pautas_oficiais').length, 1);
  assert.equal(calls.filter(t => t === 'vw_boletim_por_matricula').length, 9);
  assert.equal(calls.filter(t => t === 'frequencia_status_periodo').length, 9);

  const byRule = rule => report.pendencias.filter(p => p.regra === rule);
  assert.deepEqual(byRule('PAUTA_NAO_EMITIDA').map(p => p.turma_id), ['turma-0', 'turma-1']);
  assert.equal(byRule('PAUTA_NAO_EMITIDA')[0].detalhe.pauta_status, null);
  assert.equal(byRule('PAUTA_NAO_EMITIDA')[1].detalhe.pauta_status, 'FAILED');
  assert.equal(byRule('NOTAS_PENDENTES').length, 90);
  assert.equal(byRule('FREQUENCIAS_PENDENTES').length, 60);
  assert.equal(report.summary.total, 152);
  assert.equal(report.summary.turmas_afetadas, 30);
  // Order preserved: class by class, pauta before grades before frequency.
  const firstTurmaRules = report.pendencias.filter(p => p.turma_id === 'turma-0').map(p => p.regra);
  assert.equal(firstTurmaRules[0], 'PAUTA_NAO_EMITIDA');
  assert.ok(firstTurmaRules.indexOf('NOTAS_PENDENTES') < firstTurmaRules.indexOf('FREQUENCIAS_PENDENTES'));
});

test('sanidade em lote: erro de leitura em strict continua a falhar, nunca relatório parcial', async () => {
  for (const failTable of ['pautas_oficiais', 'vw_boletim_por_matricula', 'frequencia_status_periodo']) {
    const calls = [];
    await assert.rejects(
      engine().executarValidacoesFechamento(params(fakeSupabase(calls, { failTable }))),
      /Não foi possível confirmar/,
      failTable,
    );
  }
});

test('fechar ano não paga as consultas trimestrais', async () => {
  const calls = [];
  const report = await engine().executarValidacoesFechamento({
    supabase: fakeSupabase(calls), escolaId, acao: 'fechar_ano', anoLetivoId, strict: true,
  });
  assert.equal(calls.filter(t => ['pautas_oficiais', 'vw_boletim_por_matricula', 'frequencia_status_periodo'].includes(t)).length, 0);
  assert.equal(report.pendencias.length, 0);
});
