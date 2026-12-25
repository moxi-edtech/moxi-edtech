import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { performance } from 'node:perf_hooks'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Run the real sources in a credential-free child, with the same TypeScript
// compiler on both the Node 20 and Node 24 CI lanes. No runtime loader hooks.
if (process.env.KLASSE_ASSIGNMENT_DEADLINE_CHILD !== '1') {
  test('assignment GET loopback transport contract', { timeout: 35000 }, () => {
    const child = spawnSync(process.execPath, [
      '--test', fileURLToPath(import.meta.url),
    ], {
      env: { PATH: process.env.PATH, KLASSE_ASSIGNMENT_DEADLINE_CHILD: '1' },
      encoding: 'utf8', timeout: 32000,
    })
    assert.equal(child.error, undefined, String(child.error))
    assert.equal(child.status, 0, child.stdout + child.stderr)
    assert.match(child.stdout, /HTTP 503 at \d+ ms, socket closed, next 200, foreign 403/)
    console.log(child.stdout.trim())
  })
} else {
// Load the real GET handler and its real deadline/transport modules. Replace only
// external auth/tenant/SDK boundaries with synthetic loopback fixtures. No actual
// project credentials, writes, configuration changes or shared-database delays.
test('assignment GET maps a stalled membership read to recoverable 503; fresh GET and denial remain correct', { timeout: 30000 }, async () => {
  const seen = []
  let stalled = false
  let closed = 0
  const server = createServer(async (req, res) => {
    seen.push(req.url)
    if (req.url === '/auth/v1/user') {
      res.setHeader('content-type', 'application/json')
      res.end('{"id":"synthetic-user"}')
      return
    }
    if (req.url === '/rest/v1/rpc/klasse_institutional_membership_authority') {
      let data = ''
      for await (const chunk of req) data += chunk
      const { school } = JSON.parse(data)
      res.setHeader('content-type', 'application/json')
      if (stalled) {
        res.on('close', () => { if (!res.writableEnded) closed++ })
        res.write('{"school":') // partial body, real TCP stall
        return
      }
      res.end(JSON.stringify({ school: school === 'foreign' ? null : 'alfa' }))
      return
    }
    if (req.url === '/rest/v1/rpc/klasse_pedagogical_turma_assignment_read_v1') {
      res.setHeader('content-type', 'application/json')
      res.end('[{"synthetic":true}]')
      return
    }
    res.writeHead(500)
    res.end('unexpected')
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const origin = 'http://127.0.0.1:' + address.port
    const route = new URL('../../src/app/api/secretaria/turmas/%5Bid%5D/disciplinas/route.ts', import.meta.url).href
    const deadline = new URL('../../src/lib/supabase-read-deadline.ts', import.meta.url).href
    const refresh = new URL('../../../../packages/auth-middleware/src/refresh-singleflight.ts', import.meta.url).href
    const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
    // Compile unchanged source bodies. Only the route's static import
    // specifiers are redirected to the explicitly enumerated boundaries.
    const compile = (url, imports = new Map()) => {
      const source = readFileSync(new URL(url), 'utf8')
      const out = ts.transpileModule(source, {
        fileName: fileURLToPath(url),
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
        transformers: { before: [context => file => ts.visitNode(file, function visit(node) {
          if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
            const specifier = node.moduleSpecifier.text
            assert.ok(imports.has(specifier), 'unmapped import: ' + specifier)
            return context.factory.updateImportDeclaration(node, node.modifiers, node.importClause,
              context.factory.createStringLiteral(imports.get(specifier)), node.attributes)
          }
          return ts.visitEachChild(node, visit, context)
        })] },
      })
      return stub(out.outputText)
    }
    const refreshModule = compile(refresh)
    const boundaries = new Map([
      ['next/server', stub('export const NextResponse = { json: (body, init) => Response.json(body, init) }')],
      ['@/lib/supabase-read-deadline', compile(deadline)],
      ['@/lib/supabaseServer', stub(`import { createAuthRefreshFetch } from ${JSON.stringify(refreshModule)};
        export async function supabaseServerTyped(signal) {
          const origin = ${JSON.stringify(origin)};
          const upstream = createAuthRefreshFetch(origin, fetch, signal);
          return {
            auth: { async getUser() {
              const r = await upstream(origin + '/auth/v1/user');
              return {data:{user:await r.json()}};
            }},
            async rpc(name, args) {
              const r = await upstream(origin + '/rest/v1/rpc/' + name, {method:'POST',body:JSON.stringify(args)});
              return {data:await r.json(),error:null};
            }
          };
        }`) ],
      ['@/lib/tenant/resolveEscolaIdForUser', stub(`export async function resolveEscolaIdForUser(supabase, user, school) {
        if (user !== 'synthetic-user') throw Error('unexpected fixture actor');
        const {data} = await supabase.rpc('klasse_institutional_membership_authority', {school});
        return data.school;
      }`)],
      ['@/lib/institutional-access/authority.server', stub('export async function hasPedagogicalCapabilities(){return true}')],
      ['@/lib/escola/disciplinas', stub('export function authorizeTurmasManage(){throw Error("unexpected fallback")} export function authorizeTeacherManage(){throw Error("unexpected fallback")}')],
      ['@/lib/academico/authorize-balcao-academic-write', stub('export function authorizeBalcaoPendingAcademicWrite(){throw Error("unexpected write path")}')],
      ['@/lib/kf2', stub('export function applyKf2ListInvariants(){throw Error("unexpected fallback")}')],
      ['@/lib/professores/assignment-owners', stub('export function resolveSubjectOwners(){throw Error("unexpected fallback")}')],
      ['@/lib/academico/verify-canonical-periods-read', stub('export class CanonicalPeriodReadError extends Error {}')],
      ['@/lib/academico/read-verified-academic-trimesters', stub('export function readVerifiedAcademicTrimesters(){throw Error("unexpected fallback")}')],
    ])
    const { GET } = await import(compile(route, boundaries))
    const params = { params: Promise.resolve({ id: 'synthetic-turma' }) }
    const request = school => new Request('http://localhost/api/secretaria/turmas/synthetic-turma/disciplinas?view=atribuicoes&escola_id=' + school)
    stalled = true
    const start = performance.now()
    const timeout = await GET(request('alfa'), params)
    const elapsed = Math.round(performance.now() - start)
    assert.equal(timeout.status, 503)
    const body = await timeout.json()
    assert.equal(body.ok, false)
    assert.equal(body.code, 'ASSIGNMENT_READ_FAILED')
    assert.ok(body.requestId)
    assert.equal(timeout.headers.get('X-Correlation-ID'), body.requestId)
    assert.equal(timeout.headers.get('Cache-Control'), 'private, no-store')
    assert.ok(elapsed >= 14900 && elapsed < 20000, 'elapsed=' + elapsed)
    for (let i = 0; i < 100 && !closed; i++) await new Promise(r => setTimeout(r, 20))
    assert.equal(closed, 1)
    assert.deepEqual(seen, ['/auth/v1/user','/rest/v1/rpc/klasse_institutional_membership_authority'])
    stalled = false
    const next = await GET(request('alfa'), params)
    assert.equal(next.status, 200)
    assert.deepEqual(await next.json(), {ok:true,items:[{synthetic:true}],total:1})
    const denied = await GET(request('foreign'), params)
    assert.equal(denied.status, 403)
    assert.equal((await denied.json()).ok, false)
    assert.deepEqual(seen.slice(2), [
      '/auth/v1/user','/rest/v1/rpc/klasse_institutional_membership_authority',
      '/rest/v1/rpc/klasse_pedagogical_turma_assignment_read_v1',
      '/auth/v1/user','/rest/v1/rpc/klasse_institutional_membership_authority',
    ])
    console.log('assignment GET evidence: HTTP 503 at ' + elapsed + ' ms, socket closed, next 200, foreign 403')
  } finally {
    server.closeAllConnections()
    await new Promise(r => server.close(() => r()))
  }
})
}
