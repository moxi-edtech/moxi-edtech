import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { admissionCutoverTimestamp, admissionLocalDay, resolvePublicAdmissionCycle } from '../../src/lib/admissoes/reserva';

const planned = { public_admission_cutover: { year: 2027, starts_on: '2027-07-01' } };
const justBefore = Date.parse('2027-06-30T22:59:59.999Z');
const startsAt = Date.parse('2027-06-30T23:00:00Z');
const read = (path: string) => readFileSync(new URL('../../src/' + path, import.meta.url), 'utf8');

test('single-link intake switches once at local midnight, without activating the next year', () => {
  assert.equal(admissionCutoverTimestamp(planned.public_admission_cutover.starts_on), startsAt);
  assert.equal(admissionLocalDay(justBefore), '2027-06-30');
  assert.equal(admissionLocalDay(startsAt), '2027-07-01');
  assert.equal(resolvePublicAdmissionCycle(planned, 2026, 2026, justBefore).year, 2026);
  assert.equal(resolvePublicAdmissionCycle(planned, 2026, 2026, startsAt).year, 2027);
  assert.equal(resolvePublicAdmissionCycle(planned, 2026, 2026, startsAt).pre, false);
  assert.equal(resolvePublicAdmissionCycle(planned, 2027, 2027, startsAt).year, 2027);
  assert.equal(resolvePublicAdmissionCycle(planned, 2028, 2028, startsAt).year, 2028);
  assert.equal(resolvePublicAdmissionCycle(planned, null, null, startsAt).open, false);
});

test('invalid dates and old configurations never shift the operational year', () => {
  for (const day of ['2027-02-29', '2027-04-31', '2027-13-01', '2027-7-1']) assert.equal(admissionCutoverTimestamp(day), null);
  assert.equal(resolvePublicAdmissionCycle({}, 2026, 2026, startsAt).year, 2026);
  assert.equal(resolvePublicAdmissionCycle({ modo_portal_admissoes: 'pre_candidatura_proximo_ano' }, 2026).pre, true);
  assert.equal(resolvePublicAdmissionCycle({ ano_letivo_admissoes: 2027, ano_letivo_formais_aberto: 2027 }, 2026).open, true);
});

test('form and writer share the switch; stale tabs cannot change the submitted year', () => {
  const page = read('app/(publico)/admissoes/[escolaSlug]/candidatar/page.tsx');
  const form = read('app/(publico)/admissoes/[escolaSlug]/AdmissionForm.tsx');
  const writer = read('app/api/public/admissoes/[escolaSlug]/candidatar/route.ts');
  assert.match(page, /resolvePublicAdmissionCycle\(/);
  assert.match(page, /\.eq\("ano_letivo", activeAno\)/);
  assert.match(form, /ano_letivo: isPreCandidatura \? null : config\.ano_letivo\?\.ano/);
  assert.doesNotMatch(form, /name="ano_letivo"/);
  assert.match(writer, /ADMISSION_YEAR_CHANGED/);
  assert.match(writer, /ano_letivo: anoLetivo/);
  assert.match(writer, /\.eq\("ano_letivo", anoLetivo!\)/);
});

test('the secretariat lists classes in the year of the selected request and cannot retarget it via save', () => {
  const sheet = read('components/secretaria/AdmissaoConversionSheet.tsx');
  const list = read('hooks/useTurmas.ts');
  const writer = read('app/api/secretaria/admissoes/draft/route.ts');
  const convert = read('app/api/secretaria/admissoes/convert/route.ts');
  assert.match(sheet, /useTurmas\([\s\S]*?detail\?\.ano_letivo/);
  assert.match(list, /params\.set\("ano", String\(anoLetivo\)\)/);
  assert.match(writer, /target\?\.ano_letivo !== publicYear/);
  assert.match(convert, /targetYear !== candidatura\.ano_letivo/);
});

test('public scheduling writes the existing school settings, not the school year or rematriculation', () => {
  const config = read('app/api/secretaria/admissoes/config/route.ts');
  const legacy = read('app/api/secretaria/operacoes-academicas/proximo-ano/route.ts');
  assert.match(config, /public_admission_cutover: newCutover/);
  assert.match(config, /p_ano_letivo: nextYear/);
  assert.doesNotMatch(config, /rematricula_janelas|\.update\(\{\s*ativo:/);
  assert.match(legacy, /klasse_abrir_ingresso_proximo_ano_v1/);
  assert.doesNotMatch(legacy, /db\.from\("escolas"\)\.update|windowMutation/);
  assert.match(config, /rpc\('klasse_governance_write_v1'/);
  assert.match(config, /p_expected: escola.config_portal_admissao/);
  assert.doesNotMatch(config, /ano_letivo_admissoes: newCutover\?\.year/);
});

test('scheduled policy preserves pre-candidature and explicitly closed intake before midnight', () => {
  const pre = { ...planned, modo_portal_admissoes: 'pre_candidatura_proximo_ano' };
  assert.equal(resolvePublicAdmissionCycle(pre, 2026, 2026, justBefore).pre, true);
  assert.equal(resolvePublicAdmissionCycle(pre, 2026, 2026, justBefore).open, false);
  assert.equal(resolvePublicAdmissionCycle(pre, 2026, 2026, startsAt).open, true);
  const closed = { ...planned, ano_letivo_admissoes: 2027 };
  assert.equal(resolvePublicAdmissionCycle(closed, 2026, 2026, justBefore).open, false);
  assert.equal(resolvePublicAdmissionCycle(closed, 2026, 2026, startsAt).open, true);
  const stale = { ...pre, ano_letivo_admissoes: 2029 };
  assert.equal(resolvePublicAdmissionCycle(stale, 2028, 2028, startsAt).pre, true);
  assert.equal(resolvePublicAdmissionCycle(stale, 2028, 2028, startsAt).cutover, null);
});
