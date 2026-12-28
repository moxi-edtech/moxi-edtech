import assert from 'node:assert/strict'
import {test} from 'node:test'
import {POST} from '../app/api/leads/route'
import {confirmationPath,confirmationCookie,readConfirmation} from '../app/lib/lead-confirmation'
test('demo and diagnosis call the atomic CRM writer; no proof from error, orphan, conflict or unconfigured secret',async()=>{
 const savedFetch=globalThis.fetch, names=['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','KLASSE_LEAD_CONFIRMATION_SECRET'] as const, previous=names.map(n=>process.env[n])
 const secret='test-secret-012345678901234567890123456789'
 process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='fake';process.env.KLASSE_LEAD_CONFIRMATION_SECRET=secret
 const id='00000000-0000-4000-8000-000000000101',crm='00000000-0000-4000-8000-000000000201',submissionId='00000000-0000-4000-8000-000000000301'
 const base={nome:'QA fictício',escola:'QA escola',whatsapp:'900000000',email:'qa@example.invalid',submissionId,utm:{utm_source:'google',gclid:'synthetic',email:'not-allowed'},alunos:'1500',segmento:'privada',provincia:'Luanda',cargo:'<valor desconhecido>'}
 let calls=0, ip=0,intent='demonstracao',score=0
 const request=(payload:object)=>new Request('https://klasse.ao/api/leads',{method:'POST',headers:{'Content-Type':'application/json','cf-connecting-ip':'192.0.2.'+(++ip)},body:JSON.stringify(payload)})
 const success=()=>new Response(JSON.stringify({ok:true,id,crm_lead_id:crm,created:true}),{status:200})
 try{
  globalThis.fetch=async(url,init)=>{calls++;assert.match(String(url),/rpc\/klasse_landing_commercial_lead_v1$/);const b=JSON.parse(String(init?.body));assert.equal(b.p_submission_id,submissionId);assert.equal(b.p_intent,intent);assert.equal(b.p_score,score);assert.deepEqual(b.p_metadata.utm,{utm_source:'google',gclid:'synthetic'});assert.deepEqual(b.p_metadata.perfil,{segmento:'privada',provincia:'Luanda',alunos_faixa:'601 a 1500'});return success()}
  assert.equal((await POST(request({...base,intent,email:''}))).status,400);assert.equal(calls,0)
  const demo=await POST(request({...base,intent}));assert.equal(demo.status,200)
  assert.equal((await demo.json()).confirmationUrl,confirmationPath('demonstracao'))
  const token=demo.headers.get('set-cookie')!.split(';')[0].slice(confirmationCookie('demonstracao').length+1)
  assert.match((await readConfirmation(token,secret,'demonstracao'))??'',/^[a-f0-9]{64}$/)
  intent='diagnostico';score=15
  const answers={matriculas:3,financeiro:3,pautas:3,comunicacao:3,controlo:3}
  assert.equal((await POST(request({...base,intent,answers:{}}))).status,400)
  const diag=await POST(request({...base,intent,answers,score:20}));assert.equal(diag.status,200);assert.equal((await diag.json()).confirmationUrl,confirmationPath('diagnostico'))
  globalThis.fetch=async()=>new Response(JSON.stringify({ok:true,id}),{status:200})
  const orphan=await POST(request({...base,intent,answers}));assert.equal(orphan.status,502);assert.equal(orphan.headers.get('set-cookie'),null)
  globalThis.fetch=async()=>new Response(JSON.stringify({ok:false,error:'submission_conflict'}),{status:200})
  const conflict=await POST(request({...base,intent,answers}));assert.equal(conflict.status,409);assert.equal(conflict.headers.get('set-cookie'),null)
  globalThis.fetch=async()=>new Response(null,{status:503})
  const error=await POST(request({...base,intent,answers}));assert.equal(error.status,502);assert.equal(error.headers.get('set-cookie'),null)
  delete process.env.KLASSE_LEAD_CONFIRMATION_SECRET;globalThis.fetch=async()=>success()
  const fallback=await POST(request({...base,intent,answers}));assert.deepEqual(await fallback.json(),{ok:true,confirmationUrl:null});assert.equal(fallback.headers.get('set-cookie'),null)
 }finally{globalThis.fetch=savedFetch;names.forEach((name,i)=>{if(previous[i]===undefined)delete process.env[name];else process.env[name]=previous[i]})}
})
