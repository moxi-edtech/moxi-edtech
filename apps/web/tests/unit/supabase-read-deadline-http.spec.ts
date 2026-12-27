import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { performance } from 'node:perf_hooks'
import { withSupabaseReadDeadline, ASSIGNMENT_READ_DEADLINE_MS, SupabaseReadInterrupted } from '../../src/lib/supabase-read-deadline'
import { createAuthRefreshFetch } from '../../../../packages/auth-middleware/src/refresh-singleflight'

// Real loopback transport only. Never contacts a Supabase project or uses credentials.
test('assignment read default deadline closes slow HTTP body, prevents fallback and permits a fresh read', { timeout: 30000 }, async () => {
  const seen: string[] = []
  let closed = 0
  const server = createServer((req, res) => {
    seen.push(req.url ?? '')
    if (req.url === '/auth/v1/user') {
      res.setHeader('content-type','application/json')
      res.end('{"id":"synthetic"}')
      return
    }
    if (req.url === '/rest/v1/rpc/slow') {
      res.on('close', () => { if (!res.writableEnded) closed++ })
      res.writeHead(200, {'content-type':'application/json'})
      res.write('[') // headers and partial body, then network stalls
      return
    }
    if (req.url === '/rest/v1/rpc/denied') {
      res.writeHead(403); res.end('denied'); return
    }
    if (req.url === '/rest/v1/rpc/normal') {
      res.writeHead(200, {'content-type':'application/json'})
      res.end('[{"synthetic":true}]'); return
    }
    res.writeHead(500); res.end('unexpected')
  })
  const sleep = (ms: number) => new Promise<void>(r => setTimeout(r,ms))
  try {
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    const address=server.address()
    assert.ok(address && typeof address !== 'string')
    const origin='http://127.0.0.1:'+address.port
    const started=performance.now()
    let fallbackBlocked=false
    await assert.rejects(withSupabaseReadDeadline(new AbortController().signal, async signal => {
      const ff=createAuthRefreshFetch(origin,fetch,signal)
      const auth=await ff(origin+'/auth/v1/user')
      assert.equal(auth.status,200)
      await auth.json()
      try {
        const res=await ff(origin+'/rest/v1/rpc/slow',{method:'POST'})
        await res.json()
      } catch {
        await assert.rejects(ff(origin+'/rest/v1/rpc/forbidden-fallback'))
        fallbackBlocked=true
      }
      return 403
    }), e=>e instanceof SupabaseReadInterrupted && e.code==='SUPABASE_READ_TIMEOUT')
    const elapsed=Math.round(performance.now()-started)
    for (let i=0;i<100&&(!closed||!fallbackBlocked);i++) await sleep(20)
    assert.ok(elapsed>=ASSIGNMENT_READ_DEADLINE_MS-100 && elapsed<20000, 'elapsed='+elapsed)
    assert.equal(closed,1)
    assert.equal(fallbackBlocked,true)
    assert.deepEqual(seen,['/auth/v1/user','/rest/v1/rpc/slow'])
    const out=await withSupabaseReadDeadline(new AbortController().signal,async signal=>{
      const ff=createAuthRefreshFetch(origin,fetch,signal)
      const r=await ff(origin+'/rest/v1/rpc/normal',{method:'POST'})
      return {status:r.status,body:await r.json()}
    })
    assert.deepEqual(out,{status:200,body:[{synthetic:true}]})
    const denied=await withSupabaseReadDeadline(new AbortController().signal,async signal=>{
      const ff=createAuthRefreshFetch(origin,fetch,signal)
      const r=await ff(origin+'/rest/v1/rpc/denied',{method:'POST'})
      await r.text()
      return r.status
    })
    assert.equal(denied,403)
    const parent=new AbortController()
    const pending=withSupabaseReadDeadline(parent.signal,async signal=>{
      const ff=createAuthRefreshFetch(origin,fetch,signal)
      const r=await ff(origin+'/rest/v1/rpc/slow',{method:'POST'})
      return r.json()
    })
    // Await actual HTTP ingress before simulating the user's disconnect.
    for (let i=0;i<100&&seen.filter(x=>x==='/rest/v1/rpc/slow').length<2;i++) await sleep(20)
    assert.equal(seen.filter(x=>x==='/rest/v1/rpc/slow').length,2)
    parent.abort()
    await assert.rejects(pending,e=>e instanceof SupabaseReadInterrupted&&e.code==='SUPABASE_READ_CANCELLED')
    for(let i=0;i<100&&closed<2;i++)await sleep(20)
    assert.equal(closed,2)
    console.log('assignment read HTTP evidence: deadline '+elapsed+' ms; transport closed; fallback blocked; next read 200; denial 403; disconnect cancelled')
  } finally {
    server.closeAllConnections()
    await new Promise<void>(r=>server.close(()=>r()))
  }
})
