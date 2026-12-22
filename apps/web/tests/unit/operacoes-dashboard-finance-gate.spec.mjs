import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8');
const data = src('components/layout/escola-admin/EscolaAdminDashboardData.tsx');

test('operations dashboard guards finance reads with finance-capable roles, including Director Geral', () => {
  const guard = data.slice(data.indexOf('const financeAccess'), data.indexOf('if (mode === "admin" || !financeAllowed)'));
  assert.match(guard, /requireRoleInSchool/);
  assert.match(guard, /K12_ADMIN_ROLE_GROUP/);
  assert.match(guard, /K12_SECRETARIA_ROLE_GROUP/);
  assert.match(guard, /K12_FINANCEIRO_ROLE_GROUP/);
  assert.match(guard, /"diretor"/);
  assert.doesNotMatch(guard, /pedag/i);
});

test('finance reads are issued only after the finance guard, never for pedagogical roles', () => {
  const guardEnd = data.indexOf('if (mode === "admin" || !financeAllowed)');
  const financeRead = data.indexOf('readDashboardCore(s, validId)');
  assert.ok(guardEnd > 0 && financeRead > 0);
  // The academic projection returns before the finance block, so finance reads come after it.
  const academicReturn = data.indexOf('return <PedagogicalDashboardPresentation', guardEnd);
  assert.ok(academicReturn > guardEnd && academicReturn < financeRead, 'finance reads must come after the academic early return');
});

test('academic projection gate keeps the admin-only check for admin mode', () => {
  const block = data.slice(data.indexOf('if (mode === "admin" || !financeAllowed)'), data.indexOf('const session=await s.rpc'));
  assert.match(block, /mode === "admin"\s*\n?\s*\? await requireRoleInSchool/);
});
