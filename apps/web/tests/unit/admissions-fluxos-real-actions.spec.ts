import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isFormalAdmissionYearOpen } from '../../src/lib/admissoes/reserva';
import { toContextualPortalPath } from '../../src/lib/navigation';

const read = (path: string) => readFileSync(new URL('../../src/' + path, import.meta.url), 'utf8');
const fluxos = 'app/escola/[id]/(portal)/admin/configuracoes/fluxos/AcademicFlowSettingsWorkspace.tsx';
const page = read(fluxos);
const config = read('app/api/secretaria/admissoes/config/route.ts');

test('existing active-year and explicit future openings are represented without changing the admission policy', () => {
  assert.equal(isFormalAdmissionYearOpen(2026, null, 2026), true);
  assert.equal(isFormalAdmissionYearOpen(2027, null, 2026), false);
  assert.equal(isFormalAdmissionYearOpen(2027, 2027, 2026), true);
  assert.equal(isFormalAdmissionYearOpen(2026, 2027, 2026), false);
  assert.equal(isFormalAdmissionYearOpen(null, null, null), false);
  assert.equal(isFormalAdmissionYearOpen(Number.NaN, null, 2026), false);
  for (const path of ['app/(publico)/admissoes/[escolaSlug]/candidatar/page.tsx', 'app/api/public/admissoes/[escolaSlug]/candidatar/route.ts']) {
    assert.match(read(path), /resolvePublicAdmissionCycle\(/);
  }
});

test('the screen points to existing operations in admin and operations contexts', () => {
  const operations = '/escola/zinga/operacoes/configuracoes/fluxos';
  const routes = [
    ['/secretaria/admissoes', '/operacoes/admissoes', 'app/escola/[id]/(portal)/operacoes/admissoes/page.tsx'],
    ['/secretaria/rematricula/janelas', '/operacoes/rematricula/janelas', 'app/escola/[id]/(portal)/operacoes/rematricula/janelas/page.tsx'],
    ['/admin/operacoes-academicas/fechamento-academico', '/operacoes/academico/fechamento-academico', 'app/escola/[id]/(portal)/operacoes/academico/fechamento-academico/page.tsx'],
    ['/admin/notas', '/admin/notas', 'app/escola/[id]/(portal)/admin/notas/page.tsx'],
  ];
  for (const [path, contextual, file] of routes) {
    assert.ok(page.includes(path), path);
    assert.equal(toContextualPortalPath(path, operations), contextual, path);
    assert.ok(read(file).length > 0);
  }
  assert.doesNotMatch(page, /grade_workflow|setSteps|Automações Disponíveis|auditStatus|testHref/);
});

test('viewing rules skips the grade workflow API and academic catalogue; saving cannot rewrite the school year', () => {
  assert.match(page, /contexto=regras/);
  assert.match(page, /saved\?\.public_admissions_open/);
  assert.match(config, /contexto === 'regras' \? null : applyKf2ListInvariants/g);
  assert.doesNotMatch(page, /ano_letivo_admissoes:\s|operacoes-academicas\/proximo-ano|new Date\(/);
  assert.match(config, /resolveEscolaIdForUser\(supabase, user\.id, escolaId\)/);
  assert.match(config, /roles: \[\.\.\.ADMISSOES_MANAGE_ROLE_GROUP\]/);
});

test('opening is one action with saved rules and keeps the real prerequisites', () => {
  assert.match(page, /await confirm\(/);
  assert.doesNotMatch(page, /!canOpenHere \|\| dirty/);
  assert.match(page, /previous\.documentos_admissao_catalogo/);
  assert.match(page, /A abertura usa as regras guardadas/);
  assert.match(page, /abrir_admissoes_formais: true, ano_confirmado_abertura: year/);
  assert.match(config, /ano_confirmado_abertura !== targetYear \|\| ano_confirmado_abertura !== fallbackYear\?\.ano/);
  assert.match(config, /rpc\('get_school_operational_readiness'/);
  assert.match(config, /!badges\.curriculo_published_ok/);
  assert.match(config, /!badges\.turmas_ok/);
  assert.match(config, /!badges\.precos_ok/);
  assert.match(config, /ano_letivo_formais_aberto: confirmedOpenYear/);
});

test('legacy settings route and pedagogical projection reuse exactly the same workflow',()=>{
 assert.match(read('app/escola/[id]/(portal)/admin/configuracoes/fluxos/page.tsx'), /<AcademicFlowSettingsWorkspace/);
 assert.match(read('app/escola/[id]/direccao/page.tsx'), /configuracoes\/fluxos\/AcademicFlowSettingsWorkspace/);
 assert.match(page,/!academicOnly && <Link prefetch=\{false\} href=\{href\("\/secretaria\/admissoes"\)\}/);
 assert.match(config,/contexto !== 'regras' \|\| !await canUseAcademicFlowScope/);
});
