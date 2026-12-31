import assert from 'node:assert/strict'
import {test} from 'node:test'
import {POST} from '../app/api/google-lead/route'
import {parseGoogleLead,submissionIdFor,UNKNOWN_SCHOOL} from '../app/lib/google-lead'
import {UUID} from '../app/lib/lead-confirmation'
const key='chave-ficticia-de-teste-0123456789'
const column=(column_id:string,string_value:string,column_name?:string)=>({column_id,string_value,column_name})
const contact=[column('FULL_NAME','QA fictício'),column('PHONE_NUMBER','+244900000000'),column('EMAIL','QA@example.invalid')]
const payload={lead_id:'lead-1',api_version:'1.0',form_id:11,campaign_id:24674549972,asset_group_id:22,google_key:key,gcl_id:'clique',lead_submit_time:'2026-12-28T10:00:00Z',campo_novo:'ignorar',user_column_data:[...contact,column('COMPANY_NAME','Escola QA')]}
const send=(body:unknown)=>POST(new Request('https://klasse.ao/api/google-lead',{method:'POST',body:typeof body==='string'?body:JSON.stringify(body)}))
const ids={id:'00000000-0000-4000-8000-000000000101',crm_lead_id:'00000000-0000-4000-8000-000000000201'}
async function withServer(run:(calls:Record<string,unknown>[],respond:(r:()=>Response)=>void)=>Promise<void>){
 const savedFetch=globalThis.fetch,names=['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','KLASSE_GOOGLE_LEAD_KEY'],previous=names.map(n=>process.env[n])
 const calls:Record<string,unknown>[]=[];let next=()=>new Response(JSON.stringify({ok:true,...ids}),{status:200})
 process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='fake';process.env.KLASSE_GOOGLE_LEAD_KEY=key
 globalThis.fetch=async(url,init)=>{assert.match(String(url),/rpc\/klasse_landing_commercial_lead_v1$/);calls.push(JSON.parse(String(init?.body)));return next()}
 try{await run(calls,r=>{next=r})}finally{globalThis.fetch=savedFetch;names.forEach((n,i)=>{if(previous[i]===undefined)delete process.env[n];else process.env[n]=previous[i]})}
}
test('valid lead reaches the CRM writer as Google Ads, never with the key',()=>withServer(async calls=>{
 const response=await send(payload);assert.equal(response.status,200);assert.deepEqual(await response.json(),{})
 const [b]=calls
 assert.equal(b.p_intent,'demonstracao');assert.equal(b.p_nome,'QA fictício');assert.equal(b.p_escola,'Escola QA');assert.equal(b.p_phone,'+244900000000');assert.equal(b.p_email,'qa@example.invalid')
 assert.deepEqual((b.p_metadata as {utm:object}).utm,{utm_source:'google',utm_medium:'lead_form',gclid:'clique',gad_campaignid:'24674549972'})
 assert.equal(JSON.stringify(b).includes(key),false)
}))
test('redelivery keeps the same submission ID',()=>withServer(async calls=>{
 await send(payload);await send(payload);await send({...payload,lead_id:'lead-2'})
 assert.match(String(calls[0].p_submission_id),UUID);assert.equal(calls[0].p_submission_id,calls[1].p_submission_id);assert.notEqual(calls[0].p_submission_id,calls[2].p_submission_id)
 assert.equal(await submissionIdFor('lead-1'),calls[0].p_submission_id)
}))
test('wrong or missing key, test lead and bad payloads never reach the CRM',()=>withServer(async calls=>{
 assert.equal((await send({...payload,google_key:'errada'})).status,401)
 assert.equal((await send({...payload,google_key:undefined})).status,401)
 assert.equal((await send({...payload,is_test:true,google_key:'errada'})).status,401)
 assert.equal((await send({...payload,is_test:true})).status,200)
 assert.equal((await send('{')).status,400);assert.equal((await send('[]')).status,400);assert.equal((await send('x'.repeat(40000))).status,400)
 assert.equal((await send({...payload,user_column_data:[column('FULL_NAME','QA')]})).status,422)
 assert.equal((await send({...payload,lead_id:undefined})).status,422)
 delete process.env.KLASSE_GOOGLE_LEAD_KEY;assert.equal((await send(payload)).status,503)
 process.env.KLASSE_GOOGLE_LEAD_KEY='curta';assert.equal((await send({...payload,google_key:'curta'})).status,503)
 assert.equal(calls.length,0)
}))
test('CRM failure asks Google to retry; conflict does not',()=>withServer(async(_calls,respond)=>{
 respond(()=>new Response(null,{status:503}));assert.equal((await send(payload)).status,502)
 respond(()=>new Response(JSON.stringify({ok:true,id:ids.id})));assert.equal((await send(payload)).status,502)
 respond(()=>new Response(JSON.stringify({ok:false,error:'submission_conflict'})));assert.equal((await send(payload)).status,409)
}))
test('split name, custom school question and missing school do not lose the lead',async()=>{
 const rest=contact.slice(1),name=[column('FIRST_NAME','Ana'),column('LAST_NAME','Teste')]
 assert.equal((await parseGoogleLead({lead_id:'a',user_column_data:[...name,...rest]}))?.nome,'Ana Teste')
 assert.equal((await parseGoogleLead({lead_id:'a',user_column_data:contact}))?.escola,UNKNOWN_SCHOOL)
 assert.equal((await parseGoogleLead({lead_id:'a',user_column_data:[...contact,column('q1','Colégio QA','Nome da escola')]}))?.escola,'Colégio QA')
})
