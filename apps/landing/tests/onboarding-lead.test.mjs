import {test} from 'node:test'
import assert from 'node:assert/strict'
import {POST} from '../app/api/onboarding-lead/route.ts'
const base={escola:'Escola QA',provincia:'Benguela',municipio:'Lobito',alunos:'401 a 800 alunos',contacto:'+244923123456'}
test('onboarding lead uses marketing intake, preserves fields and handles rejected writes', async () => {
  const oldFetch=globalThis.fetch
  process.env.SUPABASE_URL='https://example.invalid'
  process.env.SUPABASE_SERVICE_ROLE_KEY='test-key'
  let captured, status=201
  globalThis.fetch=async (url,opts)=>{captured={url,body:JSON.parse(opts.body)};return new Response(null,{status})}
  let i=0
  const post=body=>POST(new Request('https://example.invalid/api/onboarding-lead',{method:'POST',headers:{'x-forwarded-for':String(++i)},body:JSON.stringify(body)}))
  try {
    assert.equal((await post(base)).status,200)
    assert.equal(captured.url,'https://example.invalid/rest/v1/marketing_leads')
    assert.deepEqual(captured.body,{nome:'',escola:'Escola QA',whatsapp:'+244923123456',email:'',score:0,origem:'onboarding_landing',metadata_json:{provincia:'Benguela',municipio:'Lobito',alunos_faixa:'401 a 800 alunos'}})
    assert.equal((await post({...base,contacto:'QA@EXAMPLE.INVALID'})).status,200)
    assert.equal(captured.body.email,'qa@example.invalid')
    assert.equal(captured.body.whatsapp,'')
    captured=null
    assert.equal((await post({...base,contacto:{}})).status,400)
    assert.equal(captured,null)
    assert.equal((await post({...base,website:'bot'})).status,200)
    assert.equal(captured,null)
    status=404
    assert.equal((await post(base)).status,500)
    globalThis.fetch=async()=>{throw new Error('connection')}
    assert.equal((await post(base)).status,500)
  } finally {globalThis.fetch=oldFetch}
})
