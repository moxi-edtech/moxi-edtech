import assert from 'node:assert/strict'
import {test} from 'node:test'
import {campaignMetadata, issueConfirmation,readConfirmation,confirmationPath,confirmationCookie} from '../app/lib/lead-confirmation'
import {commercialHref} from '../app/lib/commercial-attribution'
import {conversionPayload,selectConversionLabel} from '../app/lib/google-ads'
const secret='test-secret-012345678901234567890123456789',now=1800000000000
const id='00000000-0000-4000-8000-000000000101'
const raw=(c:string,k:string)=>c.split(';')[0].slice(k.length+1)
test('signed receipt is intent bound, ephemeral, and event ID stable across retries',async()=>{
 assert.equal(await issueConfirmation(undefined,'demonstracao',id,now),null)
 const cookie=await issueConfirmation(secret,'demonstracao',id,now);assert.ok(cookie)
 assert.match(cookie,/HttpOnly; Secure; SameSite=Lax/)
 const token=raw(cookie,confirmationCookie('demonstracao'))
 const event=await readConfirmation(token,secret,'demonstracao',now);assert.match(event??'',/^[a-f0-9]{64}$/);assert.notEqual(event,id)
 const retry=await issueConfirmation(secret,'demonstracao',id,now+1000);assert.ok(retry)
 assert.equal(await readConfirmation(raw(retry,confirmationCookie('demonstracao')),secret,'demonstracao',now+1000),event)
 assert.equal(await readConfirmation(token,secret,'diagnostico',now),null)
 assert.equal(await readConfirmation(token,secret,'demonstracao',now+600000),null)
 assert.equal(await readConfirmation(token,secret+'x','demonstracao',now),null)
 assert.equal(await readConfirmation(token.slice(0,-1)+(token.endsWith('a')?'b':'a'),secret,'demonstracao',now),null)
 assert.equal(await readConfirmation(undefined,secret,'demonstracao',now),null)
 assert.equal(confirmationPath('demonstracao'),'/obrigado/demonstracao')
 assert.equal(confirmationPath('diagnostico'),'/obrigado/diagnostico')
})
test('campaign allowlist, navigation and no personal query fields',()=>{
 assert.deepEqual(campaignMetadata({utm_source:' google ',gclid:'id',utm_campaign:'a'.repeat(300),email:'private'}),{utm_source:'google',gclid:'id',utm_campaign:'a'.repeat(256)})
 assert.equal(commercialHref('/demonstracao','?utm_source=google&gclid=123&email=a&afiliado=CODE'),'/demonstracao?utm_source=google&gclid=123&afiliado=CODE')
 assert.equal(commercialHref('/diagnostico','?email=a'),'/diagnostico')
})
test('Google event requires consent and two public identifiers and uses only opaque transaction ID',()=>{
 const eventId='a'.repeat(64),id='AW-123456',label='TEST_Demo'
 assert.equal(conversionPayload({id,label,eventId,granted:false}),null)
 assert.equal(conversionPayload({id,eventId,granted:true}),null)
 assert.equal(conversionPayload({id,label,eventId:'contact@example.invalid',granted:true}),null)
 assert.deepEqual(conversionPayload({id,label,eventId,granted:true}),{send_to:'AW-123456/TEST_Demo',transaction_id:eventId})
})

test('missing or duplicated secondary conversion label never counts diagnosis as demo',()=>{
 assert.equal(selectConversionLabel('demonstracao','primary',undefined),'primary')
 assert.equal(selectConversionLabel('diagnostico','primary',undefined),undefined)
 assert.equal(selectConversionLabel('diagnostico','primary','primary'),undefined)
 assert.equal(selectConversionLabel('diagnostico','primary','secondary'),'secondary')
})
