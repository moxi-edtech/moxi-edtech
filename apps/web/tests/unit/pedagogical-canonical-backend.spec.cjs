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
const school = '00000000-0000-4000-8000-000000000001';
const actor = '10000000-0000-4000-8000-000000000001';
function client(role = 'admin_financeiro', extras = []) {
  const state = { role, revoked: false, global: false, live: true, rotated: true, wrongSchool: false };
  const calls = [];
  return { state, calls, auth: { getUser: async () => ({ data: { user: { id: actor } } }) },
    from: table => { calls.push(['from', table]); throw Error('Unexpected table access: ' + table); },
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'klasse_institutional_membership_authority') {
        const dp = state.role === 'diretor_pedagogico';
        return { error: null, data: state.revoked ? null : {
          user_id: actor, school_id: state.wrongSchool ? 'other' : school, membership_role: state.role,
          portal: 'operacoes', approved_route_templates: [], capabilities: dp
            ? ['dashboard.read','academic.summary','curriculum.read','curriculum.manage', ...extras]
            : ['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary'],
        } };
      }
      if (name === 'klasse_auth_session_live') return { data: state.live };
      if (name === 'klasse_password_rotation_status') return { data: { required: !state.rotated, session_stale: false } };
      if (name === 'check_super_admin_role') return { data: state.global };
      if (name === 'curriculo_self_service_allowed_v1') return { data: !state.revoked };
      return { error: { message: 'Unexpected RPC' }, data: null };
    },
  };
}

test('legacy authorization is fresh, exact-actor and rejects revoked or malformed authority', async () => {
  const guards = loader()('lib/escola/disciplinas.ts'); const c = client();
  assert.equal((await guards.authorizeTurmasManage(c, school, actor)).allowed, true);
  c.state.revoked = true;
  assert.equal((await guards.authorizeTurmasManage(c, school, actor)).allowed, false);
  c.state.revoked = false; c.state.wrongSchool = true;
  assert.equal((await guards.authorizeTeacherManage(c, school, actor)).allowed, false);
  c.state.wrongSchool = false;
  assert.equal((await guards.authorizeTeacherManage(c, school, 'forged')).allowed, false);
  assert.ok(!c.calls.some(([name]) => name === 'from'), 'no profiles or admin-link fallback');
});
test('DP capabilities never authorize teacher identity, enrolments or generic school settings', async () => {
  const guards = loader()('lib/escola/disciplinas.ts');
  const c = client('diretor_pedagogico', ['classes.read','teachers.read','teachers.assign']);
  for (const guard of ['authorizeTeacherManage','authorizeTurmasManage','authorizeMatriculasManage','authorizeDisciplinaManage','authorizePedagogicalManage']) {
    assert.equal((await guards[guard](c, school, actor)).allowed, false, guard);
  }
  assert.equal((await guards.authorizeEscolaAction(c, school, actor, ['configurar_escola'])).allowed, false);
});
test('capability bridge checks current SQL snapshot, feature gate and exact acting identity', async () => {
  const authority = loader()('lib/institutional-access/authority.server.ts');
  const c = client('diretor_pedagogico', ['classes.read','teachers.read','teachers.assign']);
  const before = process.env.KLASSE_INSTITUTIONAL_PORTAL;
  try {
    process.env.KLASSE_INSTITUTIONAL_PORTAL = 'true';
    assert.equal(await authority.hasPedagogicalCapability(c, school, 'teachers.read', actor), true);
    assert.equal(await authority.hasPedagogicalCapability(c, school, 'teachers.read', 'forged'), false);
    c.state.revoked = true;
    assert.equal(await authority.hasPedagogicalCapability(c, school, 'teachers.read', actor), false);
    c.state.revoked = false; process.env.KLASSE_INSTITUTIONAL_PORTAL = 'false';
    assert.equal(await authority.hasPedagogicalCapability(c, school, 'teachers.read', actor), false);
  } finally { if (before === undefined) delete process.env.KLASSE_INSTITUTIONAL_PORTAL; else process.env.KLASSE_INSTITUTIONAL_PORTAL = before; }
});
test('curriculum writer access requires both live capability and existing SQL self-service authorization', async () => {
  const guards = loader()('lib/escola/disciplinas.ts'); const c = client('diretor_pedagogico');
  const before = process.env.KLASSE_INSTITUTIONAL_PORTAL;
  try {
    process.env.KLASSE_INSTITUTIONAL_PORTAL = 'true';
    assert.equal((await guards.authorizeCurriculumOperation(c, school, actor, 'manage')).allowed, true);
    assert.equal((await guards.authorizeCurriculumOperation(c, school, actor, 'install')).allowed, false);
    assert.ok(c.calls.some(([name]) => name === 'curriculo_self_service_allowed_v1'));
    const original = c.rpc; c.rpc = (name, args) => name === 'curriculo_self_service_allowed_v1' ? Promise.resolve({ data: false }) : original(name, args);
    assert.equal((await guards.authorizeCurriculumOperation(c, school, actor, 'manage')).allowed, false);
  } finally { if (before === undefined) delete process.env.KLASSE_INSTITUTIONAL_PORTAL; else process.env.KLASSE_INSTITUTIONAL_PORTAL = before; }
});
test('global exception cannot bypass revoked session or password rotation', async () => {
  const authority = loader()('lib/institutional-access/authority.server.ts'); const c = client();
  c.state.global = true; c.state.live = false;
  assert.equal(await authority.hasLiveGlobalSchoolAccess(c, school, actor), false);
  c.state.live = true; c.state.rotated = false;
  assert.equal(await authority.hasLiveGlobalSchoolAccess(c, school, actor), false);
});
test('teacher read queries and returns academic fields only, preserves zero, scopes and limits', async () => {
  const { readAcademicTeachers, ACADEMIC_TEACHER_FIELDS } = loader()('lib/professores/academic-read.ts');
  assert.doesNotMatch(ACADEMIC_TEACHER_FIELDS, /numero_bi|telefone|contratual|data_nascimento|email|last_login/);
  const calls = [];
  const data = { teachers: [{ id:'t', profile_id:'p', nome_completo:'Docente', carga_horaria_maxima:0, numero_bi:'SECRET', email:'SECRET' }], professores:[{ id:'old',profile_id:'p' }], escola_users:[{id:'membership',user_id:'p'}] };
  const c = { from(table) {
    const builder = { then(resolve) { return Promise.resolve({ data:data[table],error:null }).then(resolve); } };
    for (const method of ['select','eq','order','ilike','range','in']) builder[method] = (...args) => { calls.push([table,method,...args]); return builder; };
    return builder;
  } };
  const result = await readAcademicTeachers(c, school, {q:'A%_',page:2,pageSize:500});
  assert.equal(result.items[0].id,'membership'); assert.equal(result.items[0].professor_id,'old');
  assert.equal(result.items[0].carga_horaria_maxima,0);
  assert.doesNotMatch(JSON.stringify(result), /SECRET|numero_bi|contratual|email/);
  assert.ok(calls.some(c=>c[0]==='teachers'&&c[1]==='range'&&c[2]===50&&c[3]===99));
  for (const table of Object.keys(data)) assert.ok(calls.some(c=>c[0]===table&&c[1]==='eq'&&c[2]==='escola_id'&&c[3]===school));
  assert.ok(calls.some(c=>c[1]==='ilike'&&c[3]==='%A\\%\\_%'));
});
test('teacher read fails on query errors rather than fabricating empty records', async () => {
  const { readAcademicTeachers } = loader()('lib/professores/academic-read.ts');
  const c={from(){const b={then(r){return Promise.resolve({data:null,error:new Error('denied')}).then(r)}};for(const m of ['select','eq','order','range'])b[m]=()=>b;return b;}};
  await assert.rejects(readAcademicTeachers(c,school,{}),/denied/);
});

test('existing teacher API enters the academic projection before any identity/RH query', async () => {
  const c=client('diretor_pedagogico',['classes.read','teachers.read','teachers.assign']);
  const data={teachers:[{id:'t',profile_id:'p',nome_completo:'Docente',numero_bi:'SECRET'}],professores:[{id:'old',profile_id:'p'}],escola_users:[{id:'m',user_id:'p'}]};
  const seen=[];
  c.from=table=>{seen.push(table);assert.ok(Object.hasOwn(data,table),table);
    const b={then(resolve){return Promise.resolve({data:data[table],error:null}).then(resolve)}};
    for(const m of ['select','eq','order','range','in'])b[m]=()=>b;return b;};
  const route=loader({
    'next/server':{NextResponse:{json:(body,init)=>({body,status:init?.status??200})}},
    '@/lib/supabaseServer':{supabaseServerTyped:async()=>c},
    '@/lib/tenant/resolveEscolaIdForUser':{resolveEscolaIdForUser:async()=>school},
    '@/lib/authz':{requireRoleInSchool:async()=>{throw Error('legacy identity path must not run')}},
  })('app/api/secretaria/professores/route.ts');
  const before=process.env.KLASSE_INSTITUTIONAL_PORTAL;
  try{
    process.env.KLASSE_INSTITUTIONAL_PORTAL='true';
    const response=await route.GET(new Request('https://example.invalid/api/secretaria/professores?escola_id='+school));
    assert.equal(response.status,200);assert.equal(response.body.items[0].nome,'Docente');
    assert.doesNotMatch(JSON.stringify(response.body),/SECRET|numero_bi|last_login|email|telefone|contratual/);
    assert.deepEqual(seen.sort(),['escola_users','professores','teachers']);
    process.env.KLASSE_INSTITUTIONAL_PORTAL='false';seen.length=0;
    assert.equal((await route.GET(new Request('https://example.invalid/api/secretaria/professores'))).status,403);
    assert.deepEqual(seen,[]);
  }finally{if(before===undefined)delete process.env.KLASSE_INSTITUTIONAL_PORTAL;else process.env.KLASSE_INSTITUTIONAL_PORTAL=before;}
});

const oldPedagogicalCaps = [
  'exams.read','exams.review','exams.approve','grades.read','grades.reopen',
  'classes.read','teachers.read','teachers.assign','classes.create','classes.edit',
  'teachers.replace','teachers.remove','schedules.read','schedules.publish_initial',
  'schedules.sync_assignments','schedules.manage',
];
function domainSnapshot(extras = []) {
  return {user_id:actor,school_id:school,membership_role:'diretor_pedagogico',portal:'operacoes',
    approved_route_templates:[],capabilities:['dashboard.read','academic.summary','curriculum.read','curriculum.manage',...oldPedagogicalCaps,...extras]};
}
test('approved domain capabilities are accepted only in valid canonical snapshots', () => {
  const {parseInstitutionalAuthority:parse}=loader()('lib/institutional-access/authority-contract.ts');
  for(const caps of [
    ['students.read'],['attendance.read'],['lessons.review'],['reports.academic'],
    ['academic.close','attendance.read'],['calendar.read'],['calendar.read','calendar.manage'],
    ['academic.settings.manage'],['teachers.workload.manage'],['teachers.regime.manage'],
    ['documents.academic.read','documents.academic.issue'],['exams.author','exams.distribute','exams.print'],
  ]) assert.ok(parse(domainSnapshot(caps),actor,school),caps.join(','));
});
test('domain payloads cannot imply missing class, grade, calendar, document or exam authority', () => {
  const {parseInstitutionalAuthority:parse}=loader()('lib/institutional-access/authority-contract.ts');
  const invalid=[
    {...domainSnapshot(['students.read']),capabilities:domainSnapshot(['students.read']).capabilities.filter(c=>c!=='classes.read')},
    {...domainSnapshot(['academic.close','attendance.read']),capabilities:domainSnapshot(['academic.close','attendance.read']).capabilities.filter(c=>c!=='grades.read'&&c!=='grades.reopen')},
    domainSnapshot(['academic.close']),domainSnapshot(['calendar.manage']),
    domainSnapshot(['documents.academic.issue']),domainSnapshot(['documents.academic.read']),
    domainSnapshot(['exams.print']),domainSnapshot(['exams.author','exams.distribute']),
    {...domainSnapshot(['exams.author','exams.distribute','exams.print']),capabilities:domainSnapshot(['exams.author','exams.distribute','exams.print']).capabilities.filter(c=>!['exams.read','exams.review','exams.approve'].includes(c))},
  ];
  for(const snapshot of invalid) assert.equal(parse(snapshot,actor,school),null);
});
test('domain additions never accept financial, administrative, RH or generic document authority for DP', () => {
  const {parseInstitutionalAuthority:parse}=loader()('lib/institutional-access/authority-contract.ts');
  for(const cap of ['finance.read','finance.summary','reports.finance','payments.receive','enrollments.create','access.manage','staff.manage','staff.workload','school.settings','documents.issue','documents.read','not-a-real-capability']) {
    assert.equal(parse(domainSnapshot(['students.read',cap]),actor,school),null,cap);
  }
  const duplicate=domainSnapshot(['students.read','students.read']);
  assert.equal(parse(duplicate,actor,school),null);
  assert.equal(parse(domainSnapshot(['students.read']),'forged',school),null);
  assert.equal(parse(domainSnapshot(['students.read']),actor,'foreign'),null);
});
test('compound operations require all capabilities in one fresh authority snapshot', async () => {
  const {hasPedagogicalCapabilities:check}=loader()('lib/institutional-access/authority.server.ts');
  const c=client('diretor_pedagogico',[...oldPedagogicalCaps,'calendar.read']);
  const before=process.env.KLASSE_INSTITUTIONAL_PORTAL;
  try {
    process.env.KLASSE_INSTITUTIONAL_PORTAL='true';
    assert.equal(await check(c,school,['calendar.read','calendar.manage'],actor),false);
    assert.equal(c.calls.filter(([n])=>n==='klasse_institutional_membership_authority').length,1);
    assert.equal(await check(c,school,['calendar.read'],actor),true);
    c.state.revoked=true;
    assert.equal(await check(c,school,['calendar.read'],actor),false);
    const count=c.calls.length;
    assert.equal(await check(c,school,[],actor),false);
    assert.equal(c.calls.length,count,'empty requirements must not issue or grant a request');
    c.state.revoked=false;process.env.KLASSE_INSTITUTIONAL_PORTAL='false';
    assert.equal(await check(c,school,['calendar.read'],actor),false);
  } finally {if(before===undefined)delete process.env.KLASSE_INSTITUTIONAL_PORTAL;else process.env.KLASSE_INSTITUTIONAL_PORTAL=before;}
});
test('client metadata and candidate presets never grant domain capabilities', async () => {
  const {hasPedagogicalCapabilities:check}=loader()('lib/institutional-access/authority.server.ts');
  const c=client('diretor_pedagogico',oldPedagogicalCaps);
  c.auth.getUser=async()=>({data:{user:{id:actor,user_metadata:{capabilities:['students.read'],role:'admin'}}}});
  const before=process.env.KLASSE_INSTITUTIONAL_PORTAL;
  try {
    process.env.KLASSE_INSTITUTIONAL_PORTAL='true';
    assert.equal(await check(c,school,['students.read'],actor),false);
  } finally {if(before===undefined)delete process.env.KLASSE_INSTITUTIONAL_PORTAL;else process.env.KLASSE_INSTITUTIONAL_PORTAL=before;}
});
