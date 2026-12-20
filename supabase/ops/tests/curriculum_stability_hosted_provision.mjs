#!/usr/bin/env node
// Hosted synthetic fixture. No direct table writes, service-role key, fabricated JWT,
// trigger bypass or migration replay. Run from an authorized credential store.
import assert from 'node:assert/strict';
const base='https://hjmcxqchhqrjxdwrootk.supabase.co';
const school='4089c237-b2f8-4317-b2d5-8a9db07284af';
const actor='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc';
const year='610d003e-3a7e-444e-a7b5-245fc8a8edad';
const preset='esg_ciclo1';
const key=process.env.KLASSE_HOMOLOG_PUBLISHABLE_KEY;
const email=process.env.KLASSE_HOMOLOG_ADMIN_EMAIL;
const password=process.env.KLASSE_HOMOLOG_ADMIN_PASSWORD;
assert.equal(process.env.KLASSE_HOMOLOG_URL,base,'Refuse every other project');
assert.ok(key?.startsWith('sb_publishable_') && email && password,'Supply homologation-only publishable key and synthetic credentials through the authorized executor');
assert.ok(process.argv.includes('--apply'),'Explicit --apply required');
let token;
async function request(path, method='GET', body) {
  const response=await fetch(base+path,{method,headers:{apikey:key,...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(60000)});
  const data=await response.json();
  if(!response.ok) throw Error(path.split('?')[0]+' HTTP '+response.status+' '+(data.code||data.error_code||''));
  return data;
}
const rows=(table,select,filters)=>request('/rest/v1/'+table+'?'+new URLSearchParams({select,...filters}));
const rpc=(name,body)=>request('/rest/v1/rpc/'+name,'POST',body);
const ok=(result,label)=>{assert.equal(result?.ok,true,label+': rejected '+String(result?.message||result?.code||''));return result;};
const login=await request('/auth/v1/token?grant_type=password','POST',{email,password});
assert.equal(login.user?.id,actor,'Unexpected account; refusing writes');
token=login.access_token;
const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'));
assert.equal(claims.iss,base+'/auth/v1');
assert.equal(claims.sub,actor);
assert.ok(claims.session_id,'No live session in Auth-issued JWT');
assert.equal(claims.role,'authenticated');
assert.equal((await request('/auth/v1/user')).id,actor);
const tenant=await rows('escolas','id,nome',{id:'eq.'+school});
assert.equal(tenant.length,1);
assert.equal(tenant[0].nome,'KLASSE Homologação Alfa');
const years=await rows('anos_letivos','id,ano,ativo',{escola_id:'eq.'+school,ativo:'eq.true'});
assert.equal(years.length,1);assert.equal(years[0].id,year);assert.equal(years[0].ano,2026);
let courses=await rows('cursos','id,curriculum_key',{escola_id:'eq.'+school,curriculum_key:'eq.'+preset});
if(!courses.length){
  const result=ok(await rpc('curriculo_install_orchestrated',{p_escola_id:school,p_preset_key:preset,p_ano_letivo_id:year,p_auto_publish:false,p_generate_turmas:false,p_custom_data:null,p_advanced_config:{classes:['7ª Classe','8ª Classe','9ª Classe']},p_idempotency_key:'curriculum-stability-alfa-install-v1'}),'Draft installation');
  assert.equal(result.operation_status?.apply?.status,'success');
  courses=await rows('cursos','id,curriculum_key',{escola_id:'eq.'+school,curriculum_key:'eq.'+preset});
}
assert.equal(courses.length,1);
const course=courses[0].id;
const scope={escola_id:'eq.'+school,curso_id:'eq.'+course,ano_letivo_id:'eq.'+year};
const classes=await rows('classes','id,nome',scope);
assert.equal(classes.length,3);
const plan=[['7ª Classe',[['M',1]]],['8ª Classe',[['M',5]]],['9ª Classe',[['M',10],['T',10],['N',5]]]];
let offerings=await rows('school_education_offerings','id,curriculum_preset_id,calendar_profile_id,status',{escola_id:'eq.'+school,course_id:'eq.'+course,status:'eq.active'});
if(!offerings.length){
 await rpc('ensure_k12_course_offering',{p_escola_id:school,p_course_id:course,p_curriculum_preset_id:preset});
 offerings=await rows('school_education_offerings','id,curriculum_preset_id,calendar_profile_id,status',{escola_id:'eq.'+school,course_id:'eq.'+course,status:'eq.active'});
}
assert.equal(offerings.length,1);assert.equal(offerings[0].curriculum_preset_id,preset);assert.ok(offerings[0].calendar_profile_id);
for(const [name,groups] of plan){
 const cl=classes.find(c=>c.nome===name);assert.ok(cl,'Missing '+name);
 const versions=await rows('curso_curriculos','id,version,status',{...scope,classe_id:'eq.'+cl.id});
 const official=versions.filter(v=>v.status==='published');
 if(!official.length){
  const drafts=versions.filter(v=>v.status==='draft');assert.equal(drafts.length,1);
  const scope={p_school:school,p_course:course,p_year:year,p_version:drafts[0].version,p_class:cl.id};
  const started=performance.now();
  const impact=ok(await rpc('curriculo_publication_impact_v1',scope),'Preview '+name);
  const preview_ms=performance.now()-started;
  assert.equal(impact.assessments_created,0,'Provision only unpublished classes without turmas');
  assert.match(impact.digest,/^[0-9a-f]{32}$/);
  const publicationStart=performance.now();
  const result=await rpc('curriculo_publish_reviewed_v1',{...scope,p_expected_digest:impact.digest});
  assert.equal(result.length,1);ok(result[0],'Publish '+name);
  console.log(JSON.stringify({class:name,preview_ms,publication_ms:performance.now()-publicationStart}));
 }else{assert.equal(official.length,1);assert.equal(versions.filter(v=>v.status==='draft').length,0,'Unexpected draft; stop rather than publish changes');}
 for(const [shift,quantity] of groups){
  const existing=await rows('turmas','id,turma_codigo,session_id',{...scope,classe_id:'eq.'+cl.id,turno:'eq.'+shift});
  if(existing.length===quantity){assert.ok(existing.every(t=>t.turma_codigo&&t.session_id===year));continue;}
  assert.equal(existing.length,0,'Partial or divergent existing cohort; stop');
  const result=ok(await rpc('gerar_turmas_from_curriculo',{p_escola_id:school,p_curso_id:course,p_ano_letivo:2026,p_generation_params:{capacidadeMaxima:43,turmas:[{classeId:cl.id,turno:shift,quantidade:quantity}]},p_idempotency_key:'curriculum-stability-alfa-'+name[0]+'-'+shift+'-v1'}),'Generate '+name+' '+shift);
  assert.equal(result.turmas?.length,quantity);
 }
 const all=await rows('turmas','id,turno,session_id,turma_codigo',{...scope,classe_id:'eq.'+cl.id});
 assert.equal(all.length,groups.reduce((a,[,n])=>a+n,0));
 assert.ok(all.every(t=>t.session_id===year&&t.turma_codigo));
 const matrix=await rows('curso_curriculos','id,status',{...scope,classe_id:'eq.'+cl.id,status:'eq.published'});
 assert.equal(matrix.length,1);
 const subjects=await rows('curso_matriz','id',{escola_id:'eq.'+school,curso_curriculo_id:'eq.'+matrix[0].id,ativo:'eq.true'});
 assert.ok(subjects.length>0);
 const subjectIds=new Set(subjects.map(s=>s.id));
 for(const t of all){
  const links=await rows('turma_disciplinas','id,curso_matriz_id',{escola_id:'eq.'+school,turma_id:'eq.'+t.id});
  assert.equal(links.length,subjects.length);
  assert.ok(links.every(l=>subjectIds.has(l.curso_matriz_id)));
 }
 console.log(JSON.stringify({class:name,turmas:all.length,disciplinasPorTurma:subjects.length,valid:true}));
}
console.log('PASS: Alfa synthetic offering provisioned through Auth and canonical RPCs; Beta untouched.');
