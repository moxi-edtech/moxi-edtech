import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const path = '.github/workflows/balcao-academic-operations.yml';
const workflow = readFileSync(join(root, path), 'utf8');
const urls = workflow.split('\n').filter((line) => line.trim().startsWith('PGURL:'));
assert.equal(urls.length, 2);
const line = urls[0];
const syntheticJwt = [
  Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
  Buffer.from(JSON.stringify({ iss: 'supabase', role: 'service' + '_role', ref: 'fixture-only' })).toString('base64url'),
  'x'.repeat(43),
].join('.');
const cases = [
  ['JWT literal on named env line', 'docs/fixture.env', 'SUPABASE_SERVICE_ROLE_KEY=' + syntheticJwt, false],
  ['opaque literal on named env line', 'docs/fixture.env', 'SUPABASE_SERVICE_ROLE_KEY=sb_' + 'secret_' + 'x'.repeat(40), false],
  ['academic disposable service', path, line, true],
  ['actions disposable service', path, urls[1], true],
  ['different password', path, line.replace('postgres:postgres@', 'postgres:synthetic@'), false],
  ['different user', path, line.replace('postgres:postgres@', 'another:postgres@'), false],
  ['different host', path, line.replace('127.0.0.1', 'database.invalid'), false],
  ['different port', path, line.replace(':5432/', ':5433/'), false],
  ['different database', path, line.replace('balcao_academic_test', 'customer_database'), false],
  ['different file', 'docs/example.yml', line, false],
  ['extra credential on line', path, line + ' ' + 'ghp_' + 'x'.repeat(36), false],
  ['credential on following line', path, line + '\n' + 'ghp_' + 'x'.repeat(36), false],
  ['extra suffix', path, line + '?sslmode=require', false],
];
const curricularAcl = 'REVOKE ALL ON TABLE internal.pedagogical_curricular_execution_context FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;';
const installAcl = 'REVOKE ALL ON klasse_private.pedagogical_course_install_context FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;';
const curricularFile = 'supabase/ops/tests/teacher_assignment_autonomy_catalog_fixture.sql';
cases.push(
  ['exact curricular ACL fixture', curricularFile, curricularAcl, true],
  ['exact curricular ACL candidate', 'supabase/ops/candidates/pedagogical_curricular_execution_reconciliation.sql', curricularAcl, true],
  ['exact install ACL', 'supabase/ops/candidates/pedagogical_course_install_polo_scope.sql', installAcl, true],
  ['exact hosted install ACL', 'supabase/ops/candidates/pedagogical_course_install_polo_scope_hosted.sql', installAcl, true],
  ['exact reviewed ACL diff', 'agents/outputs/PENDING_APPROVAL_70670000-0000-4000-8000-000000000001.md', '+' + installAcl, true],
  ['ACL in another file', 'docs/other.sql', curricularAcl, false],
  ['ACL with appended credential', curricularFile, curricularAcl + ' ghp_' + 'x'.repeat(36), false],
  ['ACL with substituted role token', curricularFile, curricularAcl.replace('service_role,', 'service_role' + 'x'.repeat(40) + ','), false],
  ['ACL with credential on next line', curricularFile, curricularAcl + '\n' + 'sb_secret_' + 'x'.repeat(40), false],
);
// These exact fixtures are already in main. No blanket service-role or URL exception.
for (const [file, fragment] of [
  ['.github/workflows/financeiro-reaplicar-preco.yml','PGURL:'],
  ['apps/web/tests/unit/council-minutes.spec.ts','assert.doesNotMatch(route,'],
]) {
  const exact = readFileSync(join(root,file),'utf8').split('\n').find(line=>line.includes(fragment)&&(line.includes('PGURL:')||line.includes('service_'+'role')));
  assert.ok(exact,file);
  cases.push(
    ['exact published fixture: '+file,file,exact,true],
    ['fixture plus credential: '+file,file,exact+' '+'ghp_'+'x'.repeat(36),false],
    ['fixture outside approved file: '+file,'docs/unapproved-fixture.txt',exact,false],
  );
}
// The teacher-proposal test now spells the role with a character class,
// so it no longer matches the secret scanner. Keep the historical exact
// exception under positive AND negative test without reintroducing it in source.
const teacherFixture = 'apps/web/tests/unit/setup-teacher-proposals.spec.ts';
const oldTeacherAssertion = ' assert.doesNotMatch(preview,/service' + '_role|\\.insert\\(|\\.update\\(/);';
const currentTeacherAssertion = readFileSync(join(root,teacherFixture),'utf8').split('\n')
  .find(line=>line.includes('assert.doesNotMatch(preview,') && line.includes('service[_]role'));
assert.ok(currentTeacherAssertion,teacherFixture);
cases.push(
  ['historical exact teacher assertion',teacherFixture,oldTeacherAssertion,true],
  ['historical assertion plus credential',teacherFixture,oldTeacherAssertion+' ghp_'+'x'.repeat(36),false],
  ['historical assertion outside approved file','docs/unapproved-fixture.txt',oldTeacherAssertion,false],
  ['current escaped assertion',teacherFixture,currentTeacherAssertion,true],
  ['current assertion plus credential',teacherFixture,currentTeacherAssertion+' ghp_'+'x'.repeat(36),false],
);
for (const [name, file, content, allowed] of cases) {
  test(name, () => {
    const dir = mkdtempSync(join(tmpdir(), 'klasse-secret-fixture-'));
    try {
      mkdirSync(join(dir, 'scripts'));
      copyFileSync(join(root, 'scripts/check-no-secrets.sh'), join(dir, 'scripts/check-no-secrets.sh'));
      const target = join(dir, file); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, content + '\n');
      const git = (args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' }).toString().trim();
      git(['init', '-q']);
      // Only a throwaway fixture repo: no user hooks/credentials or network.
      git(['config', 'core.hooksPath', join(dir, 'empty-test-hooks')]);
      git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'empty fixture base']);
      git(['add', file]);
      git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'synthetic scanner fixture']);
      const sha = git(['rev-parse', 'HEAD']);
      const result = spawnSync('bash', [join(dir, 'scripts/check-no-secrets.sh')], { cwd: dir, encoding: 'utf8', input: `refs/heads/fixture ${sha} refs/heads/fixture ${'0'.repeat(40)}\n` });
      assert.equal(result.status, allowed ? 0 : 1, name);
      if (!allowed) {
        assert.ok(!result.stderr.includes(syntheticJwt), 'never print JWT');
        assert.ok(!result.stderr.includes('sb_' + 'secret_' + 'x'.repeat(40)), 'never print opaque key');
        assert.ok(!result.stderr.includes('ghp_' + 'x'.repeat(36)), 'never print token');
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

test('verified remote main excludes unchanged published history, not new branch or merge secrets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'klasse-secret-merge-'));
  try {
    const repo = join(dir, 'repo'), remote = join(dir, 'remote.git');
    mkdirSync(repo);
    const git = (args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString().trim();
    git(['init','-q','-b','main']);
    git(['config','core.hooksPath',join(dir,'empty-test-hooks')]);
    git(['config','user.name','Fixture']);
    git(['config','user.email','fixture@example.invalid']);
    git(['config','commit.gpgsign','false']);
    mkdirSync(join(repo,'scripts'));
    copyFileSync(join(root,'scripts/check-no-secrets.sh'),join(repo,'scripts/check-no-secrets.sh'));
    git(['commit','--allow-empty','-qm','base']);
    git(['branch','feature']);
    // Deliberately synthetic, already-published fixture content.
    const marker = 'ghp_' + 'x'.repeat(36);
    writeFileSync(join(repo,'historical.txt'),marker+'\n');
    git(['add','historical.txt']);
    git(['commit','-qm','published historical fixture']);
    const main = git(['rev-parse','HEAD']);
    git(['init','--bare','-q',remote]);
    git(['remote','add','origin',remote]);
    git(['push','-q','origin','main','feature']);
    git(['checkout','-q','feature']);
    const before = git(['rev-parse','HEAD']);
    const scan = (mode, tip, destination = remote) => spawnSync('bash',[join(repo,'scripts/check-no-secrets.sh'),mode,destination],{
      cwd:repo,encoding:'utf8',input:'refs/heads/feature '+tip+' refs/heads/feature '+before+'\n'
    });
    git(['merge','--no-ff','--no-edit',main]);
    const merged = git(['rev-parse','HEAD']);
    assert.equal(scan('--push-remote',merged).status,0);
    assert.equal(scan('--push-remote',merged,join(dir,'absent.git')).status,1);
    assert.equal(scan('--all',merged).status,1);
    writeFileSync(join(repo,'new.txt'),marker+'\n');
    git(['add','new.txt']);
    git(['commit','-qm','new synthetic credential']);
    assert.equal(scan('--push-remote',git(['rev-parse','HEAD'])).status,1);
    git(['reset','--hard',before]);
    git(['merge','--no-ff','--no-commit',main]);
    writeFileSync(join(repo,'historical.txt'),marker+'\n'+marker+'\n');
    git(['add','historical.txt']);
    git(['commit','-qm','synthetic merge resolution']);
    assert.equal(scan('--push-remote',git(['rev-parse','HEAD'])).status,1);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
