import assert from 'node:assert/strict'
import {test} from 'node:test'
import {campaignMetadata, issueConfirmation,readConfirmation,confirmationPath,confirmationCookie} from '../app/lib/lead-confirmation'
import {commercialHref} from '../app/lib/commercial-attribution'
import {adsBootstrap,adsTagId,conversionPayload,expiredAdsCookies,selectConversionLabel} from '../app/lib/google-ads'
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

function runBootstrap(saved:string|null|Error){
 const appended:{src?:string}[]=[],w:{dataLayer?:ArrayLike<unknown>[],localStorage:object}={localStorage:{getItem:()=>{if(saved instanceof Error)throw saved;return saved}}}
 const d={createElement:()=>({}),head:{appendChild:(s:{src?:string})=>{appended.push(s)}}}
 new Function('window','document',adsBootstrap('AW-123456'))(w,d)
 return {calls:(w.dataLayer??[]).map(a=>Array.from(a)),appended}
}
test('Google tag loads without a choice but consent is denied first',()=>{
 for(const saved of [null,'denied',new Error('storage blocked')]){
  const {calls,appended}=runBootstrap(saved)
  assert.deepEqual(calls[0],['consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied'}])
  assert.deepEqual(calls[1],['set','ads_data_redaction',true])
  assert.equal(calls.some(c=>c[1]==='update'),false)
  assert.equal(appended[0].src,'https://www.googletagmanager.com/gtag/js?id=AW-123456')
 }
})
test('saved permission is applied before config and never enables personalisation',()=>{
 const {calls}=runBootstrap('granted')
 const update=calls.findIndex(c=>c[1]==='update'),config=calls.findIndex(c=>c[0]==='config')
 assert.ok(update>0&&update<config)
 assert.deepEqual(calls[update][2],{ad_storage:'granted',ad_user_data:'granted',ad_personalization:'denied',analytics_storage:'denied'})
})
test('no tag without a valid ID and at least one valid label',()=>{
 assert.equal(adsTagId(undefined,'demo'),null)
 assert.equal(adsTagId("AW-1');alert(1)//",'demo'),null)
 assert.equal(adsTagId('AW-123456'),null)
 assert.equal(adsTagId('AW-123456',undefined,'diag'),'AW-123456')
})

test('withdrawing permission expires only Google Ads cookies',()=>{
 assert.deepEqual(expiredAdsCookies('a=1; _gcl_au=x; b=2','www.klasse.ao'),['_gcl_au=; Max-Age=0; Path=/','_gcl_au=; Max-Age=0; Path=/; Domain=www.klasse.ao','_gcl_au=; Max-Age=0; Path=/; Domain=klasse.ao'])
 assert.deepEqual(expiredAdsCookies('a=1','klasse.ao'),[])
})
