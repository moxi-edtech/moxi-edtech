const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const ts = require('typescript');
const root = path.resolve(__dirname, '../../..');
const base = path.join(root, 'apps/web/src/lib/institutional-access');
const cache = new Map();
function load(name) {
  if (cache.has(name)) return cache.get(name).exports;
  const module = { exports: {} }; cache.set(name, module);
  const source = fs.readFileSync(path.join(base, name + '.ts'), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
  } }).outputText;
  new Function('require', 'module', 'exports', code)(n => load(n.replace(/^\.\//, '')), module, module.exports);
  return module.exports;
}
const { parseInstitutionalAuthority } = load('authority-contract');
const rows = fs.readFileSync(0, 'utf8').trim().split('\n').filter(Boolean).map(s => JSON.parse(s));
assert.ok(rows.length >= 13, 'SQL must produce per-gate and combined snapshots');
for (const { name, payload } of rows) {
  const parsed = parseInstitutionalAuthority(payload, payload.user_id, payload.school_id);
  assert.ok(parsed, `SQL/TS authority mismatch: ${name}`);
  assert.deepEqual(parsed.capabilities, payload.capabilities, name);
  assert.equal(parsed.schoolId, payload.school_id);
  if (payload.membership_role === 'diretor_pedagogico') assert.equal(parsed.portal, 'admin');
}
console.log(`PASS: ${rows.length} real SQL fixture snapshots accepted unchanged by the TS parser`);
