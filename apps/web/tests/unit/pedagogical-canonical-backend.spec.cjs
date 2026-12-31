const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const src = path.resolve(__dirname, '../../src');

test('occupancy preserves the canonical page response through a scoped aggregate RPC and fails closed on revocation',()=>portalEnabled(async()=>{
 const c=client('diretor_pedagogico',oldPedagogicalCaps);
 const base=c.rpc;
 c.rpc=async(name,args)=>{
  if(name!=='klasse_pedagogical_occupancy_v1')return base(name,args);
  c.calls.push([name,args]);
  return c.state.revoked?{data:null,error:{code:'42501'}}:{data:{year_id:'year',total:2,classes:['8ª'],items:[{id:'class',escola_id:school,nome:'8A',classe:'8ª',turno:'M',capacidade_maxima:35,total_matriculas_ativas:20,ocupacao_percentual:57.1,status_ocupacao:'ideal'}]},error:null};
 };
 const route=api(c,'app/api/secretaria/turmas/ocupacao/route.ts',{
  '@/lib/plan/requireFeature':{requireFeature:async()=>{}},
  '@/lib/academic-year/context':{resolveAcademicYearScope:async()=>({id:'year'}),AcademicYearContextError:class extends Error{}},
 });
 const url='https://example.invalid/api/secretaria/turmas/ocupacao?classe=8%C2%AA&page_size=1';
 let r=await route.GET(new Request(url));
 assert.equal(r.status,200);assert.equal(r.body.total_turmas,2);assert.equal(r.body.tem_mais,true);
 assert.equal(r.body.grupos[0].turmas.length,1);
 assert.deepEqual(r.body.classes_disponiveis,['8ª']);
 const args=c.calls.find(x=>x[0]==='klasse_pedagogical_occupancy_v1')[1];
 assert.equal(args.p_class,'8ª');assert.equal(args.p_size,1);assert.equal(args.p_year,'year');
 assert.equal((await route.GET(new Request(url+'&minPercent=100&maxPercent=1'))).status,400);
 c.state.revoked=true;
 r=await route.GET(new Request(url));assert.equal(r.status,403);
}));

test('protected document worker rejects an incomplete signed dispatch before any queue or business mutation',async()=>{
 const writes=[];const job='20000000-0000-4000-8000-000000000001';const turma='80000000-0000-4000-8000-000000000001';
 const db={from:table=>{
  const q={select(){return q},eq(){return q},maybeSingle:async()=>({data:{id:job,escola_id:school,tipo:'anual',created_by:actor,ano_letivo_id:school,periodo_letivo_id:school,status:'PROCESSING',idempotency_key:'pedagogical-doc-v1:fixture'},error:null}),
   then(resolve,reject){return Promise.resolve({data:[{turma_id:turma,status:'QUEUED'}],error:null}).then(resolve,reject)},
   update(value){writes.push([table,value]);return q}};
  return q;
 }};
 const actorDb={auth:{getUser:async()=>({data:{user:{id:actor}},error:null})},rpc:async()=>{throw Error('business before complete dispatch')}};
 const env={SUPABASE_URL:process.env.SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY:process.env.SUPABASE_SERVICE_ROLE_KEY,SUPABASE_ANON_KEY:process.env.SUPABASE_ANON_KEY};
 try{
  process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='machine-test';process.env.SUPABASE_ANON_KEY='public-test';
  const fn=loader({
   '@/lib/academico/matricula-curricular':{curricularSelectionEnabled:()=>true},
   '@supabase/supabase-js':{createClient:(url,key)=>key==='machine-test'?db:actorDb},
   '@/inngest/client':{inngest:{createFunction:(config,fn)=>fn}},
   '@/lib/documentos/oficiaisBatchServer':{},'@/lib/documentos/listaNominalPdf':{},
   '@/lib/institutional-access/backend-contract.server':{readPedagogicalBackendContract:async()=>({documentJobsYear:true})},
  })('inngest/functions/pautas-lote.ts').pautasLote;
  await assert.rejects(fn({event:{data:{job_id:job,escola_id:school,actor_id:actor,executor_access_token:'test',turma_ids:[],tipo:'anual',periodo_letivo_id:school}},step:{run(){throw Error('render before scope')}}}),/Não foi possível/);
  assert.deepEqual(writes,[]);
 }finally{for(const [key,value] of Object.entries(env)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});
test('document pending drawer groups the flat canonical rows by discipline and trimester',()=>{
 const group=loader()('lib/documentos/pending-groups.ts').documentPendingGroups;
 const row={turma_disciplina_id:'td',disciplina_id:'d',disciplina_nome:'Física',trimestre:1,total_alunos:20,tipo:'MAC',avaliacao_id:null,notas_lancadas:0,pendentes:20};
 const items=group([row,{...row,tipo:'NPP',avaliacao_id:'av',notas_lancadas:18,pendentes:2},{...row,trimestre:2}],'class','8 A');
 assert.equal(items.length,2);assert.equal(items[0].tipos.length,2);
 assert.deepEqual(items[0].tipos.map(t=>t.status),['SEM_AVALIACAO','NOTAS_PENDENTES']);
 assert.equal(items[1].trimestre,2);assert.equal(items[0].turma_id,'class');
 assert.throws(()=>group(null,'class',null),/inválida/);
 assert.throws(()=>group([{...row,pendentes:'unknown'}],'class',null),/inválida/);
});

test('document selector exhausts scoped pages and refuses partial or failed projections',async()=>{
 const {readPedagogicalDocumentPages:read}=loader({'@/inngest/client':{inngest:{}}})('lib/institutional-access/documents.server.ts');
 const offsets=[];
 const db={from(){throw Error('raw roster');},rpc:async(name,args)=>{offsets.push(args.p_offset);return {data:{year_id:'year',items:Array.from({length:args.p_offset===0?50:2},(_,i)=>({id:args.p_offset+i})),nextOffset:args.p_offset===0?50:null},error:null}}};
 assert.equal((await read(db,'klasse_pedagogical_document_classes_v1',{p_school:school,p_year:'year'})).length,52);
 assert.deepEqual(offsets,[0,50]);
 db.rpc=async()=>({data:{year_id:'other',items:[],nextOffset:null},error:null});
 await assert.rejects(read(db,'klasse_pedagogical_document_classes_v1',{p_school:school,p_year:'year'}),e=>e.status===503);
 db.rpc=async()=>({data:null,error:{code:'42501'}});
 await assert.rejects(read(db,'klasse_pedagogical_document_pending_v1',{p_school:school,p_year:'year',p_turma:'class'}),e=>e.status===403);
});
test('official download uses actor Storage streaming after artifact authorization and never a signed URL',async()=>{
 const calls=[];const body=new ReadableStream({start(c){c.enqueue(new Uint8Array([80,75]));c.close();}});
 const job='20000000-0000-4000-8000-000000000001';
 const helper=loader({'@/inngest/client':{inngest:{}}})('lib/institutional-access/documents.server.ts');
 const db={rpc:async(name,args)=>{calls.push([name,args]);return {data:{id:job,zip_path:school+'/'+job+'/documentos_oficiais_anual.zip',zip_checksum_sha256:'a'.repeat(64)},error:null}},
 storage:{from(bucket){assert.equal(bucket,'pautas_zip');return {download(file){calls.push(['download',file]);return {asStream:async()=>({data:body,error:null})}},createSignedUrl(){throw Error('bearer URL');}}}}};
 assert.equal((await helper.streamPedagogicalDocument(db,school,job)).body,body);
 assert.equal(calls[0][0],'klasse_pedagogical_document_artifact_v1');
 db.rpc=async()=>({data:null,error:{code:'42501'}});
 await assert.rejects(helper.streamPedagogicalDocument(db,school,job),e=>e.status===403);
 assert.equal(calls.filter(c=>c[0]==='download').length,1);
});
test('document dispatch uses only frozen reservation and requires the current actor session',async()=>{
 const sent=[];
 const helper=loader({'@/inngest/client':{inngest:{send:async e=>sent.push(e)}}})('lib/institutional-access/documents.server.ts');
 const reservation={job_id:school,tipo:'anual',documento_tipo:'pauta_anual',ano_letivo_id:school,periodo_letivo_id:school,turma_ids:[school],dispatch:true};
 const db={auth:{getSession:async()=>({data:{session:{access_token:'synthetic-test-token'}}})}};
 await helper.dispatchPedagogicalDocuments(db,school,actor,reservation);
 assert.equal(sent.length,1);assert.equal(sent[0].data.actor_id,actor);
 assert.deepEqual(sent[0].data.turma_ids,reservation.turma_ids);
 db.auth.getSession=async()=>({data:{session:null}});
 await assert.rejects(helper.dispatchPedagogicalDocuments(db,school,actor,reservation),e=>e.status===401);
 await assert.rejects(helper.dispatchPedagogicalDocuments(db,school,actor,{...reservation,tipo:'lista_nominal'}),e=>e.status===503);
 await helper.dispatchPedagogicalDocuments(db,school,actor,{...reservation,dispatch:false});
 assert.equal(sent.length,1);
});
test('agenda pagination uses only the scoped RPC and never returns a failed read as zero events', async () => {
 const read=loader()('lib/institutional-access/agenda.server.ts').readPedagogicalAgenda;
 const calls=[];
 const db={from(){throw Error('raw table read');},rpc:async(name,args)=>{
  calls.push([name,args]);assert.equal(name,'klasse_pedagogical_agenda_page_v1');
  return {error:null,data:{items:Array.from({length:args.p_offset===0?50:2},(_,i)=>({id:String(args.p_offset+i),escola_id:school})),nextOffset:args.p_offset===0?50:null}};
 }};
 assert.equal((await read(db,school,'year')).data.length,52);
 assert.deepEqual(calls.map(x=>x[1].p_offset),[0,50]);
 db.rpc=async()=>({data:null,error:{code:'PGRST202'}});
 await assert.rejects(read(db,school,'year'),e=>e.status===503);
 db.rpc=async()=>({data:null,error:{code:'42501'}});
 await assert.rejects(read(db,school,'year'),e=>e.status===403);
 db.rpc=async()=>({error:null,data:{items:[{escola_id:'other'}],nextOffset:null}});
 await assert.rejects(read(db,school,'year'),/âmbito inconsistente/);
});
test('pedagogical event creation calls the audited writer with exact actor-resolved school and year', async () => {
 const calls=[];let allowed=true;
 const db={auth:{getUser:async()=>({data:{user:{id:actor}}})},from(){throw Error('pedagogical route bypassed writer');},rpc:async(name,args)=>{
  calls.push([name,args]);return {error:null,data:{id:'event',escola_id:school}};
 }};
 const route=loader({
  '@/lib/supabaseServer':{supabaseServerTyped:async()=>db},
  '@/lib/tenant/resolveEscolaIdForUser':{resolveEscolaIdForUser:async()=>school},
  '@/lib/escola/disciplinas':{authorizePedagogicalOperation:async()=>({allowed,pedagogical:true})},
  '@/lib/academic-year/context':{resolveAcademicYearContext:async()=>({anoLetivoId:'year',escolaId:school}),AcademicYearContextError:class extends Error{}},
 })('app/api/secretaria/calendario/route.ts');
 const request=()=>new Request('https://example.test/api/secretaria/calendario?escola_id='+school,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({titulo:'Reunião',inicio_at:'2026-10-01T08:00:00Z',ano_letivo_id:'year'})});
 assert.equal((await route.POST(request())).status,200);
 assert.deepEqual(calls[0],['klasse_pedagogical_agenda_event_v1',{p_school:school,p_year:'year',p_title:'Reunião',p_description:null,p_start:'2026-10-01T08:00:00Z',p_end:null,p_audience:'todos'}]);
 allowed=false;
 assert.equal((await route.POST(request())).status,403);
 assert.equal(calls.length,1);
});
test('trimester closure never finalises enrolments or freezes annual history', async () => {
 const calls=[];
 const db={from:table=>{
  calls.push(['from',table]); assert.ok(['fechamento_academico_jobs','fechamento_academico_job_steps','audit_logs'].includes(table));
  const q={update:payload=>{calls.push(['update',payload]);return q;},eq:()=>q,select:()=>q,maybeSingle:async()=>({data:{run_id:'run'},error:null}),insert:async payload=>{calls.push(['insert',table,payload]);return {error:null};}};
  return q;
 },rpc:async(name,args)=>{calls.push(['rpc',name,args]);assert.equal(name,'fechar_periodo_academico');return {error:null};}};
 const module=loader({
  '@/app/api/secretaria/fechamento-academico/validacoes/engine':{executarValidacoesFechamento:async()=>({ok:true,pendencias:[]})},
  '@/lib/academico/validate-canonical-cutover':{readCanonicalCutoverTargetReview:async()=>{throw Error('annual cutover in trimester');}},
  './closure-enrollments.server':{readClosureEnrollments:async()=>{throw Error('annual enrollment read in trimester');}},
 })('lib/secretaria/fechamentoAcademicoOrchestrator.ts');
 const result=await module.runFechamentoOrchestration({supabase:db,runId:'run',escolaId:school,executorUserId:actor,acao:'fechar_trimestre',anoLetivoId:'year',periodoLetivoId:'period',turmaIds:['class'],matriculaIds:[]});
 assert.equal(result.failed,false);
 assert.equal(calls.filter(c=>c[0]==='rpc').length,1);
 assert.ok(calls.some(c=>c[0]==='update'&&c[1].estado==='DONE'));
 assert.ok(!calls.some(c=>c[0]==='update'&&c[1].estado==='FINALIZING_ENROLLMENTS'));
 db.from=()=>({update:()=>({eq(){return this;},select(){return this;},maybeSingle:async()=>({data:null,error:{code:'42501'}})})});
 await assert.rejects(module.setJobState(db,{runId:'run',escolaId:school},'DONE'),e=>e.code==='42501');
});
test('trusted trimester uses only actor business RPCs and separate machine metadata',async()=>{
 const events=[];
 const db={from:()=>{throw Error('actor must not write queue or audit metadata')},rpc:async(name)=>{
   assert.equal(name,'fechar_periodo_academico');events.push('writer');return {error:null};
 }};
 const queue={setState:async state=>events.push('state:'+state),step:async step=>events.push('step:'+step.etapa+':'+step.status)};
 const module=loader({
  '@/app/api/secretaria/fechamento-academico/validacoes/engine':{executarValidacoesFechamento:async()=>({ok:true,pendencias:[]})},
  '@/lib/academico/validate-canonical-cutover':{readCanonicalCutoverTargetReview:async()=>{throw Error('annual cutover in trimester');}},
  './closure-enrollments.server':{readClosureEnrollments:async()=>{throw Error('annual enrollment read in trimester');}},
 })('lib/secretaria/fechamentoAcademicoOrchestrator.ts');
 await module.runFechamentoOrchestration({supabase:db,queue,runId:'run',escolaId:school,executorUserId:actor,acao:'fechar_trimestre',anoLetivoId:'year',periodoLetivoId:'period',turmaIds:['class'],matriculaIds:[]});
 assert.deepEqual(events,['state:CLOSING_PERIOD','step:CLOSING_PERIOD:STARTED','writer','step:CLOSING_PERIOD:DONE','state:DONE']);
});
test('trusted annual orchestrator executes finalization, history, freeze and cutover in order; partial failures stop',async()=>{
 for(const fail of [false,true]){
  const events=[];
  const db={from:table=>{
   assert.equal(table,'anos_letivos');const q={select:()=>q,eq:()=>q,single:async()=>({data:{ano:2024,ativo:true}}),maybeSingle:async()=>({data:{id:'next',ano:2025,ativo:false,arquivado_em:null}})};return q;
  },rpc:async(name,args)=>{
   events.push(name);
   if(name==='academic_year_transition_is_released')return {data:true};
   if(name==='finalizar_matricula_blindada')return {data:{ok:!(fail&&args.p_matricula_id==='m2'),status:fail&&args.p_matricula_id==='m2'?'incompleto':'concluido'}};
   if(name==='gerar_historico_anual'||name==='historico_set_snapshot_state')return {error:null};
   if(name==='cutover_ano_letivo_v3')return {data:{ok:true}};
   throw Error('unexpected academic RPC '+name);
  }};
  const queue={setState:async state=>events.push('state:'+state),step:async step=>events.push('step:'+step.etapa+':'+step.status)};
  const module=loader({
   '@/app/api/secretaria/fechamento-academico/validacoes/engine':{executarValidacoesFechamento:async p=>{assert.equal(p.strict,true);return {ok:true,pendencias:[]}}},
   '@/lib/academico/validate-canonical-cutover':{readCanonicalCutoverTargetReview:async()=>{throw Error('unexpected post-2025 calendar fixture');}},
   './closure-enrollments.server':{readClosureEnrollments:async()=>[{id:'m1'},{id:'m2'}]},
  })('lib/secretaria/fechamentoAcademicoOrchestrator.ts');
  const result=await module.runFechamentoOrchestration({supabase:db,queue,runId:'run',escolaId:school,executorUserId:actor,acao:'fechar_ano',anoLetivoId:'year',turmaIds:['class'],matriculaIds:[]});
  assert.equal(result.failed,fail);
  if(fail){assert.ok(events.includes('state:FAILED'));assert.ok(!events.includes('gerar_historico_anual'));assert.ok(!events.includes('cutover_ano_letivo_v3'));}
  else{
   assert.deepEqual(events.filter(x=>!x.startsWith('state:')&&!x.startsWith('step:')),['academic_year_transition_is_released','finalizar_matricula_blindada','finalizar_matricula_blindada','gerar_historico_anual','gerar_historico_anual','historico_set_snapshot_state','cutover_ano_letivo_v3']);
   assert.equal(events.at(-1),'state:DONE');
  }
 }
});
test('closing enrollment reads use the private paginated projection and reject inconsistent scope', async () => {
 const old=process.env.KLASSE_INSTITUTIONAL_PORTAL;process.env.KLASSE_INSTITUTIONAL_PORTAL='true';
 try{
  const c=client('diretor_pedagogico',['classes.read','teachers.read','teachers.assign','grades.read','attendance.read','academic.close']);
  const original=c.rpc;let bad=false;const pages=[];
  c.rpc=async(name,args)=>{
   if(name!=='klasse_pedagogical_closure_enrollments_v1')return original(name,args);
   pages.push(args);
   return {error:null,data:Array.from({length:args.p_offset===0?50:3},(_,i)=>({id:String(args.p_offset+i),aluno_id:'student',turma_id:'class',status:'ativo',session_id:bad?'other':'year',ano_letivo:2026}))};
  };
  const read=loader()('lib/secretaria/closure-enrollments.server.ts').readClosureEnrollments;
  assert.equal((await read(c,{escolaId:school,anoLetivoId:'year',turmaIds:['class']})).length,53);
  assert.deepEqual(pages.map(p=>[p.p_offset,p.p_limit]),[[0,50],[50,50]]);
  bad=true;await assert.rejects(read(c,{escolaId:school,anoLetivoId:'year',turmaIds:['class']}),/âmbito inconsistente/);
  bad=false;c.state.revoked=true;await assert.rejects(read(c,{escolaId:school,anoLetivoId:'year',turmaIds:['class']}),/autoridade académica/);
 }finally{if(old===undefined)delete process.env.KLASSE_INSTITUTIONAL_PORTAL;else process.env.KLASSE_INSTITUTIONAL_PORTAL=old;}
});
test('exam capabilities enable canonical authorship/distribution and revoke immediately', async () => {
  const old = process.env.KLASSE_INSTITUTIONAL_PORTAL;
  process.env.KLASSE_INSTITUTIONAL_PORTAL = 'true';
  try {
    const extras = ['exams.read','exams.review','exams.approve'];
    const c = client('diretor_pedagogico', extras);
    c.from = table => {
      assert.equal(table, 'escola_users');
      const q = {select:()=>q,eq:()=>q,in:()=>q,limit:async()=>({data:[{papel:c.state.role}],error:null})};
      return q;
    };
    const access = loader({
      '@/lib/supabaseServer': {supabaseServerTyped:async()=>c},
      '@/lib/tenant/resolveEscolaIdForUser': {resolveEscolaIdForUser:async(_db,uid,requested)=>uid===actor&&requested===school?school:null},
    })('lib/provas/access.ts').provaAccess;
    const review = await access(school);
    assert.deepEqual([review.ok,review.author,review.distribute,review.reviewOnly],[true,false,false,true]);
    extras.push('classes.read','teachers.read','teachers.assign','exams.author','exams.distribute','exams.print');
    const full = await access(school);
    assert.deepEqual([full.ok,full.author,full.distribute,full.reviewOnly],[true,true,true,false]);
    c.state.revoked=true;
    assert.equal((await access(school)).ok,false);
    assert.equal((await access('00000000-0000-4000-8000-000000000002')).ok,false);
    c.state.revoked=false; extras.splice(extras.indexOf('exams.print'),1);
    assert.equal((await access(school)).ok,false,'incomplete authoring bundle is not authority');
  } finally { if(old===undefined)delete process.env.KLASSE_INSTITUTIONAL_PORTAL;else process.env.KLASSE_INSTITUTIONAL_PORTAL=old; }
});
test('the proposed institutional bundle covers every current academic dashboard area without finance or access management', () => {
  const sql=fs.readFileSync(path.resolve(src,'../../../supabase/ops/candidates/pedagogical_full_academic_profile.sql'),'utf8');
  const match=sql.match(/WHEN 'diretor_pedagogico' THEN[\s\S]*?v_caps := ARRAY\[([^\]]+)\];/);
  assert.ok(match);
  const capabilities=[...match[1].matchAll(/'([^']+)'/g)].map(x=>x[1]);
  const parse=loader()('lib/institutional-access/authority-contract.ts').parseInstitutionalAuthority;
  const a=parse({user_id:actor,school_id:school,membership_role:'diretor_pedagogico',portal:'operacoes',capabilities,approved_route_templates:[]},actor,school);
  assert.ok(a);
  const routes=loader()('lib/institutional-access/director-routes.ts');
  for(const area of ['dashboard','alunos','turmas','classes','professores','docencia','horarios','curriculo','notas','provas','reaberturas','planos','frequencia','fechos','fechos-cockpit','fechos-sanidade','calendario','calendario-avaliacoes','relatorios','documentos','avaliacao'])
    assert.equal(routes.canAccessDirectorArea(a,area),true,area);
  const nav=routes.pedagogicalNavigation(a,school,actor,true);
  assert.equal(routes.directorRouteAlias('/operacoes/academico/sanidade','diretor_pedagogico'),'fechos-sanidade');
  assert.equal(routes.directorRouteAlias('/operacoes/turmas?status=pendente','diretor_pedagogico'),'turmas');
  const transitions=[["historicos","/operacoes/academico/reconciliacao-historica",["students.read","grades.read","classes.read"]],["finalistas","/operacoes/academico/reclassificacao-finalistas",["students.read","grades.read","classes.read"]],["pos-virada","/operacoes/academico/pendencias-pos-virada",["students.read","grades.read","classes.read"]],["virada","/admin/operacoes-academicas/wizard",["academic.close","grades.read","attendance.read"]],["declaracoes","/operacoes/documentos",["documents.academic.read"]],["exportacoes","/operacoes/exportacoes",["documents.academic.read"]]];
  for (const [area,path,required] of transitions) {
    const competent={...a,capabilities:[...new Set([...a.capabilities,...required])]};
    const available=new Set([area]);
    const visible=(who,areas)=>routes.pedagogicalNavigation(who,school,actor,true,areas)
      .flatMap(group=>group.children??[]).some(child=>child.href==='/escola/'+school+path);
    assert.equal(routes.directorRouteAlias(path,'diretor_pedagogico'),area);
    assert.equal(routes.directorRouteAlias(path+'/extra','diretor_pedagogico'),null);
    assert.equal(routes.directorRouteAlias(path,'diretor'),null);
    assert.equal(routes.pedagogicalActiveHref(school,area),'/escola/'+school+path);
    assert.equal(visible(competent,new Set()),false,area);
    assert.equal(visible(competent,available),true,area);
    for(const cap of required)assert.equal(visible({...competent,capabilities:competent.capabilities.filter(c=>c!==cap)},available),false,cap);
  }
  const offer='/operacoes/configuracoes/estrutura';
  assert.equal(routes.directorRouteAlias(offer,'diretor_pedagogico'),'oferta');
  assert.equal(routes.directorRouteAlias(offer+'/admin','diretor_pedagogico'),null);
  assert.equal(routes.directorRouteAlias(offer,'diretor'),null);
  assert.equal(routes.pedagogicalActiveHref(school,'oferta'),'/escola/'+school+offer);
  const hasOffer=items=>items.flatMap(x=>x.children??[]).some(x=>x.href.endsWith(offer));
  assert.equal(hasOffer(nav),false);
  const installer={...a,capabilities:[...new Set([...a.capabilities,'classes.create','classes.edit'])]};
  assert.equal(hasOffer(routes.pedagogicalNavigation(installer,school,actor,true,new Set(['oferta']))),true);
  for(const cap of ['classes.read','classes.create','classes.edit','curriculum.read','curriculum.manage']){
    const restricted={...installer,capabilities:installer.capabilities.filter(x=>x!==cap)};
    assert.equal(hasOffer(routes.pedagogicalNavigation(restricted,school,actor,true,new Set(['oferta']))),false,cap);
  }
  assert.equal(routes.directorRouteAlias('/operacoes/classes','diretor_pedagogico'),'classes');
  assert.equal(routes.directorRouteAlias('/operacoes/classes/550e8400-e29b-41d4-a716-446655440000','diretor_pedagogico'),'classes');
  assert.equal(routes.directorRouteAlias('/operacoes/classes/not-a-uuid','diretor_pedagogico'),null);
  assert.equal(routes.directorRouteAlias('/operacoes/classes/550e8400-e29b-41d4-a716-446655440000/disciplinas','diretor_pedagogico'),null);
  assert.equal(routes.pedagogicalActiveHref(school,'classes'),`/escola/${school}/operacoes/classes`);
  assert.equal(routes.canAccessDirectorArea({...a,capabilities:a.capabilities.filter(c=>c!=='curriculum.read')},'classes'),false);
  assert.ok(nav.flatMap(x=>x.children??[]).some(x=>x.label==='Pendentes'&&x.href.endsWith('/operacoes/turmas?status=pendente')));
  const labels=nav.flatMap(x=>[x.label,...(x.children??[]).map(y=>y.label)]);
  for(const label of ['Alunos','Turmas & Classes','Professores','Planos de aula','Frequência','Gestão de Notas','Central de provas','Agenda escolar','Pautas','Mapa de Aproveitamento','Fecho do trimestre'])
    assert.ok(labels.includes(label),label);
  for(const label of ['Financeiro','Matrículas','Acessos ao Portal','Funcionários','Subscrição'])
    assert.ok(!labels.includes(label),label);
});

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
      if (name === 'klasse_institutional_membership_context') {
        assert.equal(args.p_context_only,true);
        assert.equal(args.p_school,school);
        if(state.revoked||!state.live||!state.rotated)return {data:null,error:null};
        return {error:null,data:{
          user_id:actor,school_id:state.wrongSchool?'other':school,
          membership_role:state.role,global_actor:state.global,
          profile_role:state.global?'super_admin':null,
          role_allowed:args.p_roles===null?null:state.global||args.p_roles.includes(state.role),
        }};
      }
      if (name === 'klasse_institutional_membership_authority') {
        const dp = state.role === 'diretor_pedagogico';
        return { error: null, data: state.revoked ? null : {
          user_id: actor, school_id: state.wrongSchool ? 'other' : school, membership_role: state.role,
          portal: state.portal ?? 'operacoes', approved_route_templates: [], capabilities: state.caps ?? (dp
            ? ['dashboard.read','academic.summary','curriculum.read','curriculum.manage', ...extras]
            : ['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary']),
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
function readyContract(overrides={}) {
  return {version:1,school_id:school,actor_id:actor,worker:false,privacy:true,students:true,teachers:true,document_jobs_year:true,...overrides};
}
function academicClient(response, overrides={}) {
  const calls=[];
  return {calls,auth:{getUser:async()=>({data:{user:{id:actor}},error:null})},
    from(table){throw Error('Private table access: '+table)},
    async rpc(name,args){calls.push([name,args]);
      if(name==='klasse_pedagogical_backend_contract_v1')return {data:readyContract(overrides),error:null};
      return response;
    }};
}
const academicTeacher={id:'membership',user_id:'p',teacher_id:'t',professor_id:'old',nome:'Docente',nome_completo:'Docente',cargo:'professor',habilitacoes:null,area_formacao:null,turnos_disponiveis:[],carga_horaria_maxima:0,carga_lectiva_limite_minutos:null};
test('teacher reader uses a database page with minimal fields and no post-page filtering',async()=>{
  const {readAcademicTeachers,ACADEMIC_TEACHER_FIELDS}=loader()('lib/professores/academic-read.ts');
  assert.doesNotMatch(ACADEMIC_TEACHER_FIELDS,/numero_bi|telefone|contratual|email/);
  const page={items:[academicTeacher],page:{limit:50,offset:50,hasMore:true}};
  const c=academicClient({data:page,error:null});
  assert.deepEqual(await readAcademicTeachers(c,school,{q:'A%_',page:2,pageSize:500}),page);
  assert.deepEqual(c.calls[1],['klasse_pedagogical_teachers_page_v1',{p_school:school,p_query:'A%_',p_page:2,p_limit:50}]);
});
test('teacher reader fails closed on unavailable schema, SQL errors, bad pages and private fields',async()=>{
  const {readAcademicTeachers}=loader()('lib/professores/academic-read.ts');
  for(const c of [
    academicClient({data:null,error:{message:'denied'}}),
    academicClient({data:{items:[],page:{limit:20,offset:20,hasMore:false}},error:null}),
    academicClient({data:{items:[{...academicTeacher,numero_bi:'SECRET'}],page:{limit:20,offset:0,hasMore:false}},error:null}),
    academicClient({data:null,error:null},{privacy:false}),
  ])await assert.rejects(readAcademicTeachers(c,school,{}),/contrato de dados/);
});
test('existing teacher API enters the academic projection before any identity query',()=>portalEnabled(async()=>{
  const c=client('diretor_pedagogico',['classes.read','teachers.read','teachers.assign']);
  const nativeRpc=c.rpc;
  c.rpc=async(name,args)=>name==='klasse_pedagogical_backend_contract_v1'?{data:readyContract(),error:null}:
    name==='klasse_pedagogical_teacher_directory_v1'?{data:{items:[{...academicTeacher,has_logged_in:true,atribuicoes:[],carga_horaria_real:4}],page:{limit:20,offset:0,hasMore:false}},error:null}:nativeRpc(name,args);
  const route=api(c,'app/api/secretaria/professores/route.ts',{
    '@/lib/authz':{requireRoleInSchool:async()=>{throw Error('legacy path')}},
  });
  const response=await route.GET(new Request('https://example.invalid/api/secretaria/professores'));
  assert.equal(response.status,200);assert.equal(response.body.items[0].nome,'Docente');
  assert.equal(response.body.items[0].has_logged_in,true);
  assert.equal(response.body.items[0].carga_horaria_real,4);
  assert.doesNotMatch(JSON.stringify(response.body),/numero_bi|last_login|email|telefone|contratual/);
  for (const code of ['PGRST202','42501']) {
    let oldCalls=0;
    c.rpc=async(name,args)=>{
      if(name==='klasse_pedagogical_backend_contract_v1') return {data:readyContract(),error:null};
      if(name==='klasse_pedagogical_teacher_directory_v1') return {data:null,error:{code}};
      if(name==='klasse_pedagogical_teachers_page_v1') {
        oldCalls++;
        return {data:{items:[academicTeacher],page:{limit:20,offset:0,hasMore:false}},error:null};
      }
      return nativeRpc(name,args);
    };
    const result=await route.GET(new Request('https://example.invalid/api/secretaria/professores'));
    assert.equal(result.status,code==='PGRST202'?200:503);
    assert.equal(oldCalls,code==='PGRST202'?1:0);
  }
  c.rpc=async(name,args)=>name==='klasse_pedagogical_backend_contract_v1'?{data:null,error:{code:'PGRST202'}}:nativeRpc(name,args);
  assert.equal((await route.GET(new Request('https://example.invalid/api/secretaria/professores'))).status,503);
}));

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

function operationClient(extras, responses) {
  const c=client('diretor_pedagogico',[...oldPedagogicalCaps,...extras]);
  c.from=table=>{
    const state={table,steps:[],action:'read'};
    c.calls.push(['from',table,state]);
    const b={then(resolve,reject){const r=typeof responses==='function'?responses(state):responses[table];if(!r)throw Error('Unexpected query '+table);return Promise.resolve(r).then(resolve,reject)}};
    for(const method of ['select','eq','is','in','or','order','range','limit','maybeSingle','single','update','insert','abortSignal','gte']) b[method]=(...args)=>{state.steps.push([method,...args]);if(['update','insert'].includes(method))state.action=method;return b};
    return b;
  };
  return c;
}
const jsonResponse={NextResponse:{json:(body,init)=>({body,status:init?.status??200,headers:init?.headers})}};
function api(c,file,extra={}) {
  return loader({
    'next/server':jsonResponse,
    '@/lib/supabaseServer':{supabaseServerTyped:async()=>c},
    '@/lib/supabase/route-client':{createRouteClient:async()=>c},
    '@/lib/tenant/resolveEscolaIdForUser':{resolveEscolaIdForUser:async()=>school},
    '@/lib/tenant/resolveEscolaParam':{resolveEscolaParam:async()=>({escolaId:school})},
    ...extra,
  })(file);
}
async function portalEnabled(run) {
  const before=process.env.KLASSE_INSTITUTIONAL_PORTAL;
  try{process.env.KLASSE_INSTITUTIONAL_PORTAL='true';return await run()}
  finally{if(before===undefined)delete process.env.KLASSE_INSTITUTIONAL_PORTAL;else process.env.KLASSE_INSTITUTIONAL_PORTAL=before}
}
test('operation bridge revalidates exact actor, preserves legacy inheritance and never falls back from a revoked DP',()=>portalEnabled(async()=>{
  const {authorizePedagogicalOperation:check}=loader()('lib/escola/disciplinas.ts');
  const c=client('diretor_pedagogico',[...oldPedagogicalCaps,'lessons.review']);
  assert.equal((await check(c,school,actor,'lessons.review',['admin'])).allowed,true);
  assert.equal((await check(c,school,actor,'calendar.manage',['diretor_pedagogico'])).allowed,false);
  assert.equal((await check(c,school,'forged','lessons.review',['admin'])).allowed,false);
  c.state.revoked=true;assert.equal((await check(c,school,actor,'lessons.review',['admin'])).allowed,false);
  const legacy=client('admin_secretaria');
  assert.equal((await check(legacy,school,actor,'lessons.review',['secretaria'])).allowed,true);
}));
test('plan review API always uses pending CAS for DP and reports stale decisions',()=>portalEnabled(async()=>{
  const c=operationClient(['lessons.review'],()=>({data:null,error:null}));
  const route=api(c,'app/api/secretaria/planos-aula/route.ts');
  const response=await route.PATCH(new Request('https://example.invalid/api/secretaria/planos-aula?id=20000000-0000-4000-8000-000000000001',{method:'PATCH',body:JSON.stringify({status:'aprovado',expected_updated_at:'2026-12-13T12:00:00Z'})}));
  assert.equal(response.status,409);
  const update=c.calls.find(([name])=>name==='from')[2];
  assert.ok(update.steps.some(([name,key,value])=>name==='eq'&&key==='status'&&value==='enviado'));
  assert.ok(update.steps.some(([name,key,value])=>name==='eq'&&key==='updated_at'&&value==='2026-12-13T12:00:00Z'));
  assert.ok(update.steps.some(([name,key,value])=>name==='eq'&&key==='escola_id'&&value===school));
  c.state.revoked=true;c.calls.length=0;
  assert.equal((await route.GET(new Request('https://example.invalid/api/secretaria/planos-aula'))).status,403);
  assert.ok(!c.calls.some(([name])=>name==='from'));
}));
test('school plan review separates list from full detail and counts all pages',()=>portalEnabled(async()=>{
  const planId='20000000-0000-4000-8000-000000000001',teacherId='20000000-0000-4000-8000-000000000002',offeringId='20000000-0000-4000-8000-000000000003',classId='20000000-0000-4000-8000-000000000004',matrixId='20000000-0000-4000-8000-000000000005',subjectId='20000000-0000-4000-8000-000000000006';
  let owner=false;
  const c=operationClient(['lessons.review'],q=>{
    const fields=q.steps.find(step=>step[0]==='select')?.[1]??'';
    if(q.table==='planos_aula')return {count:51,error:null,data:[{id:planId,tema:'Funções',status:'enviado',professor_id:teacherId,turma_disciplina_id:offeringId,created_by:owner?actor:'other',updated_at:'2026-12-13T12:00:00Z',...(fields.includes('metodologia')?{metodologia:'Exercícios',anotacoes_alunos_avaliados:'Nota interna'}:{})}]};
    if(q.table==='escolas')return {data:{nome:'Escola Teste',logo_url:null},error:null};
    if(q.table==='professores')assert.equal(fields,'id,profile_id','legacy professores has no nome column');
    const records={professores:[{id:teacherId,profile_id:owner?actor:'other'}],turma_disciplinas:[{id:offeringId,turma_id:classId,curso_matriz_id:matrixId}],turmas:[{id:classId,nome:'10.ª A',turno:'M'}],curso_matriz:[{id:matrixId,disciplina_id:subjectId}],disciplinas_catalogo:[{id:subjectId,nome:'Matemática'}]};
    return {data:records[q.table]??[],error:null};
  });
  const originalRpc=c.rpc.bind(c);
  c.rpc=async(name,args)=>{
    if(name==='tenant_profiles_by_ids'){
      assert.deepEqual(args,{p_user_ids:[owner?actor:'other']});
      return {data:[{user_id:owner?actor:'other',nome:'Professor Teste'}],error:null};
    }
    return originalRpc(name,args);
  };
  const route=api(c,'app/api/secretaria/planos-aula/route.ts');
  const url='https://example.invalid/api/secretaria/planos-aula?school='+school;
  const list=await route.GET(new Request(url+'&pending=1'));
  assert.equal(list.status,200);assert.equal(list.body.total,51);assert.equal(list.body.page.nextOffset,50);
  assert.equal(list.body.items[0].metodologia,undefined);assert.equal(list.body.items[0].created_by,undefined);assert.equal(list.body.items[0].can_review,false);
  const full=await route.GET(new Request(url+'&requestId='+planId+'&detail=1'));
  assert.equal(full.status,200);assert.equal(full.body.items[0].professor_nome,'Professor Teste');assert.equal(full.body.items[0].turma_nome,'10.ª A');assert.equal(full.body.items[0].disciplina_nome,'Matemática');assert.equal(full.body.items[0].metodologia,'Exercícios');assert.equal(full.body.items[0].escola_nome,'Escola Teste');assert.equal(full.body.items[0].can_review,true);
  owner=true;
  const own=await route.GET(new Request(url+'&requestId='+planId+'&detail=1'));
  assert.equal(own.body.items[0].can_review,false);
  const withoutVersion=await route.PATCH(new Request(url+'&id='+planId,{method:'PATCH',body:JSON.stringify({status:'aprovado'})}));
  assert.equal(withoutVersion.status,400);
  const withoutReason=await route.PATCH(new Request(url+'&id='+planId,{method:'PATCH',body:JSON.stringify({status:'devolvido',expected_updated_at:'2026-12-13T12:00:00Z'})}));
  assert.equal(withoutReason.status,400);
}));
test('student academic reader passes all academic filters and sorting to SQL before pagination',async()=>{
  const service=loader()('lib/services/alunos.service.ts');
  const student={id:'student',aluno_id:'student',origem:'aluno',nome:'Aluno',numero_processo:'42',status:'ativo',created_at:'2026-01-01T00:00:00Z',status_matricula:'ativo',turma_id:actor,turma_nome:'Turma A',turma_codigo:null,turma_ano:2026,classe_id:school,turno:'M'};
  const result={items:[student],page:{limit:1,offset:1,nextOffset:2,hasMore:true,nextCursor:null}};
  const c=academicClient({data:result,error:null});
  const filters={q:'A%,_"',turmaId:actor,classeId:school,turno:'manha',statusMatricula:'ativo',limit:1,page:2,orderBy:'nome_asc'};
  assert.deepEqual(await service.listAlunos(c,school,filters,{academicOnly:true,academicYearId:actor,includeFinanceiro:true}),result);
  assert.deepEqual(c.calls[1],['klasse_pedagogical_students_page_v1',{p_school:school,p_year:actor,p_filters:{...filters,offset:1}}]);
  assert.doesNotMatch(JSON.stringify(result),/email|responsavel|bolsa|financeira|codigo_ativacao/);
  c.calls.length=0;
  for(const filters of [{bolsa:'sim'},{documento:'sem'},{situacaoFinanceira:'devedor'},{orderBy:'nome_desc'},{cursorCreatedAt:'2026-01-01),status.eq.ativo',cursorId:actor}])
    await assert.rejects(service.listAlunos(c,school,filters,{academicOnly:true}),service.InvalidAlunoFiltersError);
  assert.equal(c.calls.length,0);
});
test('student reader rejects private data and never falls back to raw tables',async()=>{
  const service=loader()('lib/services/alunos.service.ts');
  const c=academicClient({data:{items:[{id:'x',bi_numero:'SECRET'}],page:{limit:20,offset:0,nextOffset:null,hasMore:false,nextCursor:null}},error:null});
  await assert.rejects(service.listAlunos(c,school,{}, {academicOnly:true}),/contrato de dados/);
  c.rpc=async()=>({data:null,error:{code:'PGRST202'}});
  await assert.rejects(service.listAlunos(c,school,{}, {academicOnly:true}),/contrato de dados/);
});
test('shared student API chooses academic projection before legacy sorting and enrichment',()=>portalEnabled(async()=>{
  const c=operationClient(['students.read'],{});
  const selected=[];
  const service={InvalidAlunoFiltersError:class extends Error{},parseAlunoListFilters:()=>({orderBy:'nome_asc'}),listAlunos:async(_c,_s,_f,options)=>{selected.push(options);return{items:[{id:'student',nome:'Aluno'}],page:{limit:20}}},listAllAlunos:()=>{throw Error('Full mixed export must not run')}};
  const route=api(c,'app/api/secretaria/alunos/route.ts',{
    '@/lib/services/alunos.service':service,
    '@/lib/academic-year/context':{resolveAcademicYearContext:async()=>({anoLetivoId:'year'}),AcademicYearContextError:class extends Error{}},
  });
  const response=await route.GET(new Request('https://example.invalid/api/secretaria/alunos?order_by=nome_asc'));
  assert.equal(response.status,200);assert.equal(selected[0].academicOnly,true);assert.equal(selected[0].academicYearId,'year');
  assert.ok(!c.calls.some(([name])=>name==='from'));
}));
test('attendance API uses the authorized student projection, stored evidence and summaries, and bounds pages',()=>portalEnabled(async()=>{
  const c=operationClient(['attendance.read','students.read'],{
    anos_letivos:{data:{id:'year'},error:null},
    periodos_letivos:{data:null,error:null},
    frequencias:{data:[{id:'entry',status:'presente'}],error:null},
    frequencia_status_periodo:{data:[{percentual_presenca:80}],error:null},
  });
  const calls=[];
  const route=api(c,'app/api/secretaria/matriculas/[matriculaId]/frequencia/route.ts',{
    '@/lib/aluno/load-dossier-data':{DossierReadError:class extends Error{},loadAlunoDossierData:async(args)=>{
      calls.push(args);return {academicEnrollments:[{id:actor,turmaId:'class',year:2026}]};
    }},
  });
  const ctx={params:Promise.resolve({matriculaId:actor})};
  const url='https://example.invalid/frequencia?aluno_id='+actor+'&escola_id='+school;
  assert.equal((await route.GET(new Request(url+'&limit=51'),ctx)).status,400);
  assert.equal(calls.length,0);
  const response=await route.GET(new Request(url+'&limit=20&page=2'),ctx);
  assert.equal(response.status,200);assert.equal(response.body.resumos[0].percentual_presenca,80);
  assert.equal(calls[0].pedagogical,true);assert.equal(calls[0].alunoId,actor);
  assert.ok(!c.calls.some(([,table])=>table==='matriculas'));
  const entries=c.calls.find(([,table])=>table==='frequencias')[2];
  assert.ok(entries.steps.some(([m,a,b])=>m==='range'&&a===20&&b===39));
  c.calls.length=0;
  assert.equal((await route.GET(new Request(url+'&periodo_letivo_id='+actor),ctx)).status,404);
  assert.ok(!c.calls.some(([,table])=>table==='frequencias'));
  assert.equal((await route.GET(new Request(url),{params:Promise.resolve({matriculaId:school})})).status,404);
  assert.ok(!c.calls.some(([,table])=>table==='frequencias'));
  assert.equal((await route.GET(new Request('https://example.invalid/frequencia'),ctx)).status,400);
  c.state.revoked=true;
  assert.equal((await route.GET(new Request(url),ctx)).status,403);
}));
test('academic workspace dossier HTTP branch requires exact DP authority and never reads operational tables',()=>portalEnabled(async()=>{
 const c=operationClient(['students.read','attendance.read'],{anos_letivos:{data:{ano:2026},error:null}});
 const calls=[];
 const route=api(c,'app/api/secretaria/alunos/[id]/dossier/route.ts',{
   '@/lib/supabaseServer':{supabaseServer:async()=>c},
   '@/lib/aluno/load-dossier-data':{DossierReadError:class extends Error{},loadAlunoDossierData:async args=>{calls.push(args);return {aluno:{id:actor,perfil:{escola_id:school}},servicos:[{secret:'not serialized'}]};}},
   '@/lib/matriculas/load-student-lifecycle':{carregarCicloVidaAluno:()=>{throw Error('Operational lifecycle must not run');}}
 });
 const ctx={params:Promise.resolve({id:actor})};
 const url='https://example.invalid/dossier?context=academic&escola_id='+school;
 const result=await route.GET(new Request(url+'&ano_letivo_id='+school),ctx);
 assert.equal(result.status,200);assert.equal(result.body.academicOnly,true);assert.equal(result.body.canReadAttendance,true);
 assert.equal(result.body.servicos,undefined);assert.equal(calls[0].selectedYear,2026);assert.equal(calls[0].pedagogical,true);
 assert.ok(!c.calls.some(([kind,table])=>kind==='from'&&table!=='anos_letivos'));
 const before=calls.length;
 assert.equal((await route.GET(new Request('https://example.invalid/dossier?context=academic'),ctx)).status,403);
 c.state.revoked=true;
 assert.equal((await route.GET(new Request(url),ctx)).status,403);
 assert.equal(calls.length,before);
}));
test('calendar read capability never authorizes the assessment writer',()=>portalEnabled(async()=>{
  const c=operationClient(['calendar.read'],{});
  const route=api(c,'app/api/escola/[id]/calendario-avaliacoes/route.ts',{
    '@/lib/academico/assessment-calendar-print-server':{},
  });
  const response=await route.POST(new Request('https://example.invalid/calendar',{method:'POST',body:JSON.stringify({action:'publish',ids:[actor]})}),{params:Promise.resolve({id:school})});
  assert.equal(response.status,403);assert.ok(!c.calls.some(([name])=>name==='from'));
  assert.ok(!c.calls.some(([name])=>name==='publicar_calendario_avaliacoes'));
}));

test('lesson-only approval summary never queries grade, document, exam or cash approval data',()=>portalEnabled(async()=>{
  const c=operationClient(['lessons.review'],state=>{
    if(state.table==='escola_users')return{data:[{papel:'diretor_pedagogico'}],error:null};
    if(state.table==='planos_aula')return{count:7,data:null,error:null};
    throw Error('Unrelated approval query '+state.table);
  });
  c.rpc=client('diretor_pedagogico',['classes.read','teachers.read','teachers.assign','lessons.review']).rpc;
  const route=api(c,'app/api/portal-actions/academic/route.ts',{
    '@/lib/authz':{createSchoolRoleGuard:async()=>({user:{id:actor},requireRoleInSchool:async()=>({error:{status:403}})})},
  });
  const response=await route.GET(new Request('https://example.invalid/actions?school='+school+'&actor='+actor+'&portal=admin'));
  assert.equal(response.status,200);assert.equal(response.body.planos,7);
  assert.equal(response.body.academicAuthorized,true);assert.equal(response.body.reabertura,null);
  assert.deepEqual(c.calls.filter(([m])=>m==='from').map(([,t])=>t).sort(),['escola_users','planos_aula']);
}));
test('calendar academic overview uses the bounded agenda RPC instead of mixed raw general events for DP',()=>portalEnabled(async()=>{
  const c=operationClient(['calendar.read'],{
    anos_letivos:{data:[{id:'year',ano:2026,ativo:true,data_inicio:'2026-01-01',data_fim:'2026-12-31'}],error:null},
    school_education_offerings:{data:[],error:null},
  });
  const originalRpc=c.rpc;
  c.rpc=(name,args)=>name==='klasse_pedagogical_agenda_page_v1'
    ?Promise.resolve({data:{items:[],nextOffset:null},error:null}):originalRpc(name,args);
  const route=api(c,'app/api/secretaria/calendario/route.ts',{
    '@/lib/academic-year/context':{resolveAcademicYearContext:async()=>({anoLetivoId:'year'}),AcademicYearContextError:class extends Error{}},
    '@/lib/academico/calendar-events-read':{readScopedAcademicCalendarEvents:async()=>[],CalendarEventScopeError:class extends Error{}},
  });
  assert.equal((await route.GET(new Request('https://example.invalid/calendar'))).status,200);
  assert.ok(!c.calls.some(([,table])=>table==='events'));
}));
test('workload API projects academic limits, rejects contractual changes and uses the existing writer',()=>portalEnabled(async()=>{
  const c=operationClient(['teachers.workload.manage'],{professores:{data:{id:actor},error:null}});
  const baseRpc=c.rpc;
  c.rpc=(name,args)=>{
    c.calls.push(['writer',name,args]);
    if(name==='get_teacher_workload_config')return Promise.resolve({data:[{unidade:'tempos',limite:20,tempos_atribuidos:10,minutos_atribuidos:450,contratual_minutos:2400}],error:null});
    if(name==='configure_teacher_workload_atomic')return Promise.resolve({data:null,error:null});
    return baseRpc(name,args);
  };
  const route=api(c,'app/api/escolas/[id]/professores/[profileId]/carga-lectiva/route.ts'),ctx={params:Promise.resolve({id:school,profileId:actor})};
  const response=await route.GET(new Request('https://example.invalid/workload'),ctx);
  assert.equal(response.status,200);assert.equal(response.body.item.limite,20);assert.ok(!Object.hasOwn(response.body.item,'contratual_minutos'));
  c.calls.length=0;
  const post=body=>route.POST(new Request('https://example.invalid/workload',{method:'POST',body:JSON.stringify(body)}),ctx);
  assert.equal((await post({unidade:'tempos',limite:25,contratual_minutos:null})).status,403);
  assert.ok(!c.calls.some(([,name])=>name==='configure_teacher_workload_atomic'));
  assert.equal((await post({unidade:'tempos',limite:25})).status,200);
  assert.ok(c.calls.some(([m,n,a])=>m==='writer'&&n==='configure_teacher_workload_atomic'&&a.p_contratual_minutos===null&&a.p_limite===25));
}));
test('regime capability alone cannot invoke a replacement writer',()=>portalEnabled(async()=>{
  const c=operationClient(['teachers.regime.manage'],{});
  c.rpc=client('diretor_pedagogico',['classes.read','teachers.read','teachers.assign','teachers.regime.manage']).rpc;
  const route=api(c,'app/api/escolas/[id]/professores/docencia-turma/route.ts');
  const response=await route.POST(new Request('https://example.invalid/docencia',{method:'POST',body:JSON.stringify({
    turma_id:actor,regime:'trocar_titular',professor_anterior_id:actor,professor_novo_id:school,
  })}),{params:Promise.resolve({id:school})});
  assert.equal(response.status,403);assert.ok(!c.calls.some(([m])=>m==='from'));
}));

test('nominal pure helpers defer the server boundary but authenticated exports still require the canonical guard',async()=>{
 const c=operationClient([],{turmas:{data:{escola_id:school},error:null}});
 let allowed=false;const seen=[];
 const service=loader({
  '@/lib/escola/disciplinas':{authorizeTurmasManage:async(...args)=>{seen.push(args);return{allowed}}},
  '@/lib/tenant/resolveEscolaIdForUser':{resolveEscolaIdForUser:async()=>school},
 })('lib/documentos/listaNominalService.ts');
 await assert.rejects(service.authorizeNominalExport(c,actor,{turmaId:actor}),error=>error.status===403);
 assert.equal(seen.length,1);assert.equal(seen[0][0],c);assert.equal(seen[0][1],school);assert.equal(seen[0][2],actor);
 allowed=true;
 assert.equal(await service.authorizeNominalExport(c,actor,{turmaId:actor}),school);
 assert.equal(seen.length,2,'the guard executes for every real export request');
});

test('backend contract distinguishes missing RPC from operational errors and checks actor/school',async()=>{
  const {readPedagogicalBackendContract}=loader()('lib/institutional-access/backend-contract.server.ts');
  for(const code of ['PGRST202','42883']) {
    const c={rpc:async()=>({data:null,error:{code}})};
    assert.deepEqual(await readPedagogicalBackendContract(c,school,actor),{privacy:false,students:false,teachers:false,documentJobsYear:false});
  }
  await assert.rejects(readPedagogicalBackendContract({rpc:async()=>({error:{code:'42501'}})},school,actor),/contrato de dados/);
  for(const overrides of [{actor_id:'forged'},{school_id:actor},{worker:true},{version:2},{privacy:false}]) {
    const c={rpc:async()=>({data:readyContract(overrides),error:null})};
    const result=await readPedagogicalBackendContract(c,school,actor);
    assert.equal(result.students,false);assert.equal(result.teachers,false);
  }
  const c={rpc:async()=>({data:readyContract({actor_id:null,worker:true}),error:null})};
  assert.equal((await readPedagogicalBackendContract(c,school,null,true)).documentJobsYear,true);
  assert.equal((await readPedagogicalBackendContract(c,school,actor)).documentJobsYear,false);
});

const docOverrides={
  '@/inngest/client':{inngest:{send:async()=>({}),createFunction:(_config,handler)=>handler}},
  '@/lib/plan/requireFeature':{requireFeature:async()=>{}},
  '@/lib/audit':{recordAuditServer:async()=>{}},
  '@/lib/academic-year/context':{resolveAcademicYearContext:async()=>({anoLetivoId:actor,anoLetivoLabel:'2026/2027'}),AcademicYearContextError:class extends Error{}},
  '@/lib/academico/read-verified-academic-trimesters':{readVerifiedAcademicTrimesters:async()=>[],requireVerifiedTrimester:()=>({id:actor,numero:3})},
};
function documentsClient(ready,role='admin_financeiro') {
  const c=operationClient(['documents.academic.read','documents.academic.issue'],state=>{
    const selected=state.steps.find(([m])=>m==='select')?.[1]??'';
    if(state.table==='turmas')return{data:[{id:actor,session_id:actor,ano_letivo_id:actor}],error:null};
    if(state.table==='pautas_lote_itens')return{data:[{id:actor,turma_id:actor,status:'QUEUED'}],error:null};
    assert.equal(state.table,'pautas_lote_jobs');
    if(!ready)assert.doesNotMatch(selected,/ano_letivo_id/,'legacy header must not name the absent column');
    if(state.action==='insert') {
      const payload=state.steps.find(([m])=>m==='insert')[1];
      assert.equal(Object.hasOwn(payload,'ano_letivo_id'),ready);
      return{data:{id:actor},error:null};
    }
    if(state.action==='update')return{data:null,error:null};
    if(state.steps.some(([m])=>m==='single'))return{data:{id:actor,status:'SUCCESS'},error:null};
    if(state.steps.some(([m])=>m==='maybeSingle'))return{data:null,error:null};
    if(selected==='id')return{data:[],count:0,error:null};
    return{data:[{id:actor,status:'SUCCESS',zip_path:'fixture.zip',pautas_lote_itens:[]}],error:null};
  });
  c.state.role=role;
  const rpc=c.rpc;
  c.rpc=(name,args)=>{
    if(name==='klasse_pedagogical_job_metadata_v1'){
      c.calls.push([name,args]);
      const job={id:actor,status:'SUCCESS',zip_path:'PRIVATE_ZIP',manifest_path:'PRIVATE_MANIFEST',itens:[{id:actor,turma_id:actor,status:'SUCCESS',pdf_path:'PRIVATE_PDF'}]};
      return Promise.resolve({data:args.p_job?{job,page:{offset:args.p_offset,limit:50,nextOffset:null}}:{items:[job]},error:null});
    }
    return name==='klasse_pedagogical_backend_contract_v1'?
    Promise.resolve(ready?{data:readyContract(),error:null}:{data:null,error:{code:'PGRST202'}}):rpc(name,args);
  };
  return c;
}
for(const ready of [false,true]) {
  test('document list and status retain DG access with schema ready='+ready,async()=>{
    const c=documentsClient(ready);
    const list=api(c,'app/api/secretaria/documentos-oficiais/lote/route.ts',docOverrides);
    const response=await list.GET(new Request('https://example.invalid/api/lotes'));
    assert.equal(response.status,200);assert.match(response.body.items[0].download_url,/download$/);
    const status=api(c,'app/api/secretaria/documentos-oficiais/lote/[id]/status/route.ts',docOverrides);
    assert.equal((await status.GET(new Request('https://example.invalid/api/status'),{params:Promise.resolve({id:actor})})).status,200);
  });
  for(const [file,body,params,status] of [
    ['app/api/escola/[id]/admin/turmas/bulk-print/route.ts',{turma_ids:[actor]}, {params:Promise.resolve({id:school})},202],
    ['app/api/secretaria/documentos-oficiais/lote/route.ts',{turma_ids:[actor],tipo:'lista_nominal'},undefined,202],
    ['app/api/secretaria/operacoes-academicas/virada/gerar-pautas-lote/route.ts',{},undefined,200],
  ])test('document creator is compatible before/after optional year: '+ready+' '+file,async()=>{
    const c=documentsClient(ready);
    const route=api(c,file,docOverrides);
    const response=await route.POST(new Request('https://example.invalid/api/lotes',{method:'POST',body:JSON.stringify(body)}),params);
    assert.equal(response.status,status,JSON.stringify(response.body));
    assert.ok(c.calls.some(([m,t,s])=>m==='from'&&t==='pautas_lote_jobs'&&s.action==='insert'));
  });
}
test('pedagogical document reads stay closed before SQL privacy and year contracts',()=>portalEnabled(async()=>{
  const c=documentsClient(false,'diretor_pedagogico');
  const route=api(c,'app/api/secretaria/documentos-oficiais/lote/route.ts',docOverrides);
  assert.equal((await route.GET(new Request('https://example.invalid/api/lotes'))).status,409);
  assert.ok(!c.calls.some(([m])=>m==='from'));
}));

test('academic students accept ISO cursors including PostgreSQL microseconds and offsets; reject malformed or incomplete cursors before SQL',async()=>{
 const service=loader()('lib/services/alunos.service.ts');
 const result={items:[],page:{limit:20,offset:0,nextOffset:null,hasMore:false,nextCursor:null}};
 for(const cursorCreatedAt of ['2026-12-11T19:15:00Z','2026-12-11T19:15:00.123456+00:00','2026-12-11T19:15:00-03:00']){
   const c=academicClient({data:result,error:null});
   assert.deepEqual(await service.listAlunos(c,school,{cursorCreatedAt,cursorId:actor},{academicOnly:true}),result);
   assert.equal(c.calls[1][1].p_filters.cursorCreatedAt,cursorCreatedAt);
 }
 for(const filters of [{cursorCreatedAt:'2026-12-11T19:15:00Z'},{cursorId:actor},{cursorCreatedAt:'2026-13-11T19:15:00Z',cursorId:actor},{cursorCreatedAt:'2026-12-11T19:15:00',cursorId:actor},{cursorCreatedAt:'2026-12-11T19:15:00Z',cursorId:actor,orderBy:'nome_asc'}]){
   const c=academicClient({data:result,error:null});
   await assert.rejects(service.listAlunos(c,school,filters,{academicOnly:true}),service.InvalidAlunoFiltersError);
   assert.equal(c.calls.length,0);
 }
});

test('pedagogical document projections omit artifact locations, hashes and internal errors; DG retains legacy fields',()=>portalEnabled(async()=>{
 for(const role of ['diretor_pedagogico','admin_financeiro']){
  const c=documentsClient(true,role);
  const list=api(c,'app/api/secretaria/documentos-oficiais/lote/route.ts',docOverrides);
  const response=await list.GET(new Request('https://example.invalid/api/lotes'));
  assert.equal(response.status,200);
  const status=api(c,'app/api/secretaria/documentos-oficiais/lote/[id]/status/route.ts',docOverrides);
  assert.equal((await status.GET(new Request('https://example.invalid/api/status'),{params:Promise.resolve({id:actor})})).status,200);
  const projections=c.calls.filter(([m,t])=>m==='from'&&['pautas_lote_jobs','pautas_lote_itens'].includes(t)).map(([,t,s])=>[t,s.steps.find(([m])=>m==='select')?.[1]??'']);
  if(role==='diretor_pedagogico'){
   assert.equal(projections.length,0);
   assert.equal(c.calls.filter(([name])=>name==='klasse_pedagogical_job_metadata_v1').length,2);
   assert.equal(response.body.items[0].download_url,null);
   assert.doesNotMatch(JSON.stringify(response.body),/PRIVATE_|zip_path|manifest_path|pdf_path/);
  }else{
   assert.equal(projections.length,3);
   for(const [table,columns] of projections)assert.match(columns,table==='pautas_lote_jobs'?/zip_path/:/pdf_path/);
  }
 }
}));
test('student APIs report unavailable academic reader as HTTP 503 without legacy fallback',()=>portalEnabled(async()=>{
 for(const path of ['app/api/escolas/[id]/admin/alunos/route.ts','app/api/secretaria/alunos/route.ts']){
  const c=operationClient(['students.read'],{});
  const rpc=c.rpc;
  c.rpc=(name,args)=>name==='klasse_pedagogical_backend_contract_v1'?Promise.resolve({data:null,error:{code:'PGRST202'}}):rpc(name,args);
  const route=api(c,path,{
   '@/lib/academic-year/context':{resolveAcademicYearContext:async()=>({anoLetivoId:actor}),AcademicYearContextError:class extends Error{}},
  });
  const response=await route.GET(new Request('https://example.invalid/alunos'),{params:Promise.resolve({id:school})});
  assert.equal(response.status,503,JSON.stringify(response.body));
  assert.equal(response.headers['Cache-Control'],'private, no-store');
  assert.ok(!c.calls.some(([m])=>m==='from'));
 }
}));

function dossierTestClient(payload,contract=readyContract()){
 const c=client('diretor_pedagogico',['classes.read','teachers.read','teachers.assign','students.read']);
 c.from=(table)=>{
   c.calls.push(['from',table]);
   assert.equal(table,'escola_users','no raw personal or financial read');
   const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:{papel:'diretor_pedagogico',tenant_type:'k12'},error:null})};
   return query;
 };
 const native=c.rpc;
 c.rpc=async(name,args)=>{
   if(name==='klasse_pedagogical_backend_contract_v1'){c.calls.push([name,args]);return {data:contract,error:null};}
   if(name==='get_aluno_dossier'||name==='get_aluno_dossier_contextual'){c.calls.push([name,args]);return {data:payload,error:null};}
   return native(name,args);
 };
 return c;
}
const dossierOverrides={
 '@/lib/financeiro/legacy-competencies':{loadLegacyCompetencies:()=>{throw Error('legacy finance');}},
 '@/lib/academico/matricula-curricular':{loadCurricularSelection:()=>{throw Error('raw enrichment');}},
 '@/lib/student-records/contract':{},
 '@/lib/student-records/intake-context':{},
 '@/lib/financeiro/issued-monthly-receipts':{loadIssuedMonthlyReceipts:()=>{throw Error('receipt enrichment');}},
 '@/lib/financeiro/servicosPagamento':{},
};
test('exact pedagogical dossier consumes existing contextual RPC and never enriches private fields',()=>portalEnabled(async()=>{
 const student='a1000000-0000-4000-8000-000000000001';
 const raw={academic_only:true,financeiro:null,perfil:{id:student,escola_id:school,nome:'Ana',numero_processo:'A1',status:'ativo',bi_numero:'PRIVATE_BI',encarregado_telefone:'PRIVATE_PHONE'},ano_letivo_ativo:2026,matricula_ativa:{id:actor},historico:[{id:actor,turma_id:school,ano_letivo:2026,status:'ativo',turma:'7 A',classe:'7',numero_matricula:'001'}]};
 const c=dossierTestClient(raw);
 const {loadAlunoDossierData}=loader(dossierOverrides)('lib/aluno/load-dossier-data.ts');
 const result=await loadAlunoDossierData({supabase:c,escolaId:school,alunoId:student,selectedYear:2026,pedagogical:true});
 assert.equal(result.aluno.perfil.nome,'Ana');
 assert.equal(result.aluno.matricula_atual.matricula_id,actor);
 assert.deepEqual(result.academicEnrollments,[{id:actor,turmaId:school,year:2026}]);
 const noCurrent=await loadAlunoDossierData({supabase:dossierTestClient({...raw,matricula_ativa:null}),escolaId:school,alunoId:student,pedagogical:true});
 assert.equal(noCurrent.aluno.matricula_atual,null);
 assert.equal(result.aluno.perfil.bi_numero,null);
 assert.equal(result.aluno.perfil.responsavel_tel,null);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE_BI|PRIVATE_PHONE/);
 assert.deepEqual(c.calls.find(([name])=>name==='get_aluno_dossier_contextual')[1],{p_escola_id:school,p_aluno_id:student,p_ano_letivo:2026});
 for(const [payload,contract,status] of [
   [raw,readyContract({privacy:false}),503],
   [{...raw,academic_only:false},readyContract(),503],
   [{...raw,financeiro:{total_pago:1}},readyContract(),503],
   [{...raw,perfil:{...raw.perfil,escola_id:'foreign'}},readyContract(),503],
 ]){
  const denied=dossierTestClient(payload,contract);
  await assert.rejects(loadAlunoDossierData({supabase:denied,escolaId:school,alunoId:student,pedagogical:true}),e=>e.status===status);
  assert.ok(denied.calls.filter(([m])=>m==='from').every(([,table])=>table==='escola_users'));
 }
 await assert.rejects(loadAlunoDossierData({supabase:dossierTestClient(raw),escolaId:school,alunoId:student,pedagogical:false}),e=>e.status===403);
}));

test('missing job metadata RPC fails closed without raw table fallback',()=>portalEnabled(async()=>{
 const c=documentsClient(true,'diretor_pedagogico');
 const rpc=c.rpc;
 c.rpc=(name,args)=>name==='klasse_pedagogical_job_metadata_v1'?Promise.resolve({data:null,error:{code:'PGRST202'}}):rpc(name,args);
 const list=api(c,'app/api/secretaria/documentos-oficiais/lote/route.ts',docOverrides);
 const result=await list.GET(new Request('https://example.invalid/api/lotes'));
 assert.equal(result.status,503);
 const status=api(c,'app/api/secretaria/documentos-oficiais/lote/[id]/status/route.ts',docOverrides);
 assert.equal((await status.GET(new Request('https://example.invalid/api/status'),{params:Promise.resolve({id:actor})})).status,503);
 assert.ok(!c.calls.some(([m,t])=>m==='from'&&['pautas_lote_jobs','pautas_lote_itens'].includes(t)));
}));

test('daily lessons delegate exact school/year and attendance authority to canonical RPC',()=>portalEnabled(async()=>{
  for(const [role,caps,expected] of [
    ['diretor_pedagogico',[...oldPedagogicalCaps,'students.read','attendance.read'],200],
    ['diretor_pedagogico',[],403],['admin_financeiro',[],200],
  ]){
    const c=client(role,caps),reads=[];const rpc=c.rpc;
    c.rpc=(name,args)=>{
      if(name!=='school_daily_execution_v1')return rpc(name,args);
      reads.push(args);
      return {abortSignal:async()=>({data:{ok:true,items:[],summary:{}},error:null})};
    };
    const route=loader({
      '@/lib/supabaseServer':{supabaseServerTyped:async()=>c},
      '@/lib/tenant/resolveEscolaIdForUser':{resolveEscolaIdForUser:async()=>school},
      '@/lib/academic-year/context':{resolveAcademicYearScope:async(_db,input)=>{assert.equal(input.escolaId,school);return {id:'year'}},AcademicYearContextError:class extends Error{}},
    })('app/api/secretaria/aulas/route.ts');
    const response=await route.GET(new Request('http://localhost/api/secretaria/aulas?data=2026-12-12&escola_id='+school+'&summary=1'));
    assert.equal(response.status,expected);
    if(expected===403){assert.deepEqual(reads,[]);continue;}
    assert.equal((await response.json()).ok,true);
    assert.deepEqual(reads,[{p_school:school,p_year:'year',p_day:'2026-12-12',p_summary_only:true,p_detail_aula:null}]);
    const foreign=await route.GET(new Request('http://localhost/api/secretaria/aulas?school='+school+'&escola_id=foreign'));
    assert.equal(foreign.status,403);
    assert.equal(reads.length,1);
  }
}));

test('individual results use only exact enrollment, preserve zero and exemption, and separate annual snapshots from engine projections',async()=>{
 const student='a1000000-0000-4000-8000-000000000001';
 const enrollment={id:actor,turmaId:school,year:2026};
 const c=operationClient(['students.read'],{
   anos_letivos:{data:{id:school},error:null},
   vw_boletim_por_matricula:{data:[{disciplina_id:school,disciplina_nome:'Matemática',trimestre:1,nota_final:0,status:null,has_missing:false,needs_config:false,total_notas:3},{disciplina_id:school,disciplina_nome:'Matemática',trimestre:2,nota_final:15,status:null,has_missing:true,needs_config:false,total_notas:1}],error:null},
   historico_anos:{data:{id:actor,resultado_final:'transitou',media_geral:13,data_fechamento:'2026-07-01'},error:null},
   historico_disciplinas:{data:[{id:school,disciplina_id:school,disciplina_nome:'Matemática',nota_final:12,media_final:17,status_final:'aprovado'}],error:null},
   exame_resultados:{data:[{id:actor,nota:0,estado:'validado',sessao:{id:actor,tipo:'exame',modalidade:'escrito'},componente:{exame_sessao_id:actor,codigo:'prova',nota_max:20},disciplina:{matriz:{disciplina:{nome:'Matemática'}}}}],error:null},
 });
 c.rpc=async(name,args)=>{c.calls.push([name,args]);return {data:{items:[{key:'grade1',matricula_id:actor,turma_id:school,disciplina_id:school,disciplina:'Matemática',avaliacao_tipo:'MAC',valor:0,is_isento:false},{key:'grade2',matricula_id:actor,turma_id:school,disciplina_id:school,disciplina:'Matemática',avaliacao_tipo:'NPP',valor:null,is_isento:true}],hasMore:false},error:null}};
 const read=loader()('lib/aluno/academic-results.server.ts').loadAcademicResults;
 const result=await read(c,{schoolId:school,studentId:student,enrollment,page:1,term:null});
 assert.equal(result.notas[0].valor,0);assert.equal(result.notas[1].is_isento,true);
 assert.deepEqual(result.classificacoes[0].trimestres,[{trimestre:1,nota:0,status:'disponivel'},{trimestre:2,nota:null,status:'pendente'}]);
 assert.equal(result.oficial.disciplinas[0].nota_final,12);assert.equal(result.oficial.media,13);
 assert.equal(result.exames[0].nota,0);
 assert.deepEqual(c.calls[0][1],{p_school:school,p_mode:'student',p_filters:{turma:school,matricula:actor,offset:0,limit:50}});
 for(const table of ['vw_boletim_por_matricula','historico_anos','exame_resultados']){
  const steps=c.calls.find(([,t])=>t===table)[2].steps;
  assert.ok(steps.some(([m,k,v])=>m==='eq'&&k==='matricula_id'&&v===actor),table);
  assert.ok(steps.some(([m,k,v])=>m==='eq'&&k==='aluno_id'&&v===student),table);
 }
 assert.ok(c.calls.find(([,t])=>t==='historico_anos')[2].steps.some(([m,k,v])=>m==='eq'&&k==='snapshot_status'&&v==='fechado'));
 c.calls.length=0;c.rpc=async()=>({data:{items:[{key:'foreign',matricula_id:school,turma_id:school,disciplina_id:school}],hasMore:false},error:null});
 await assert.rejects(read(c,{schoolId:school,studentId:student,enrollment,page:1,term:null}),e=>e.status===503);
 assert.equal(c.calls.length,0,'no secondary reads after malformed grade scope');
 c.rpc=async()=>({error:{code:'42501'},data:null});
 await assert.rejects(read(c,{schoolId:school,studentId:student,enrollment,page:1,term:null}),e=>e.status===403);
});
test('academic grade section rejects forged matricula and requires exact grades capability before reading',()=>portalEnabled(async()=>{
 const c=operationClient(['students.read'],{anos_letivos:{data:{ano:2026},error:null}});
 const calls=[];
 const route=api(c,'app/api/secretaria/alunos/[id]/dossier/route.ts',{
  '@/lib/supabaseServer':{supabaseServer:async()=>c},
  '@/lib/aluno/load-dossier-data':{DossierReadError:class extends Error{},loadAlunoDossierData:async()=>({aluno:{id:actor,perfil:{escola_id:school}},academicEnrollments:[{id:actor,turmaId:school,year:2026}]})},
  '@/lib/aluno/academic-results.server':{AcademicResultsReadError:class extends Error{},loadAcademicResults:async(_db,scope)=>{calls.push(scope);return {matriculaId:scope.enrollment.id,notas:[]}}},
  '@/lib/matriculas/load-student-lifecycle':{carregarCicloVidaAluno:()=>{throw Error('Operational lifecycle must not run');}}
 });
 const ctx={params:Promise.resolve({id:actor})};
 const url='https://example.invalid/dossier?context=academic&section=grades&escola_id='+school+'&matricula_id=';
 assert.equal((await route.GET(new Request(url+school),ctx)).status,404);
 assert.equal(calls.length,0);
 const response=await route.GET(new Request(url+actor+'&page=2&term=1'),ctx);
 assert.equal(response.status,200);assert.equal(response.body.matriculaId,actor);assert.equal(calls[0].term,1);assert.equal(calls[0].page,2);
 c.state.revoked=true;
 assert.equal((await route.GET(new Request(url+actor),ctx)).status,403);assert.equal(calls.length,1);
}));

test('shared staff results require live exact institutional role, not a portal hint or finance role',async()=>{
 const {readAcademicResultsAccess}=loader()('lib/aluno/academic-results.server.ts');
 for(const role of ['admin_financeiro','secretaria','admin','admin_escola','staff_admin','admin_secretaria','admin_secretario','secretaria_financeiro']){
  const c=client(role);
  assert.equal(await readAcademicResultsAccess(c,school,actor),'staff',role);
  c.state.revoked=true;assert.equal(await readAcademicResultsAccess(c,school,actor),null);
  c.state.revoked=false;c.state.wrongSchool=true;assert.equal(await readAcademicResultsAccess(c,school,actor),null);
  c.state.wrongSchool=false;c.state.live=false;assert.equal(await readAcademicResultsAccess(c,school,actor),null);
  c.state.live=true;c.state.rotated=false;assert.equal(await readAcademicResultsAccess(c,school,actor),null);
  c.state.rotated=true;c.state.global=true;assert.equal(await readAcademicResultsAccess(c,school,actor),null);
 }
 for(const role of ['financeiro','professor','aluno'])assert.equal(await readAcademicResultsAccess(client(role),school,actor),null);
 assert.equal(await readAcademicResultsAccess(client('secretaria'),school,'forged'),null);
});
test('staff grade-only route rejects unauthorized enrollment without loading full dossier or privileged DP RPC',async()=>{
 const c=client('secretaria');let reads=0;
 const route=api(c,'app/api/secretaria/alunos/[id]/dossier/route.ts',{
  '@/lib/supabaseServer':{supabaseServer:async()=>c},
  '@/lib/aluno/load-dossier-data':{DossierReadError:class extends Error{},loadAlunoDossierData:async()=>{throw Error('no operational or financial dossier')}},
  '@/lib/aluno/academic-results.server':{
   AcademicResultsReadError:class extends Error{},
   readAcademicResultsAccess:async()=>c.state.revoked?null:'staff',
   resolveStaffAcademicEnrollment:async(_db,s,a,m,y)=>{assert.equal(s,school);assert.equal(a,actor);assert.equal(y,2026);return m===actor?{id:actor,turmaId:school,year:2026}:null},
   loadAcademicResults:async(_db,scope)=>{reads++;assert.equal(scope.access,'staff');return {matriculaId:scope.enrollment.id,notas:[]}}
  },
  '@/lib/matriculas/load-student-lifecycle':{carregarCicloVidaAluno:()=>{throw Error('not an operational request')}}
 });
 const ctx={params:Promise.resolve({id:actor})};
 const url='https://example.invalid/dossier?context=staff&section=grades&escola_id='+school+'&ano=2026&matricula_id=';
 assert.equal((await route.GET(new Request(url+school),ctx)).status,404);assert.equal(reads,0);
 const response=await route.GET(new Request(url+actor),ctx);
 assert.equal(response.status,200);assert.equal(response.body.matriculaId,actor);
 c.state.revoked=true;assert.equal((await route.GET(new Request(url+actor),ctx)).status,403);assert.equal(reads,1);
});
test('staff exact enrollment uses existing RLS relation and does not accept a mismatched academic session',async()=>{
 const row={id:actor,turma_id:school,ano_letivo:2026,session_id:school,turma:{id:school,ano_letivo:2026,ano_letivo_id:school,session_id:school}};
 const c=operationClient([], {matriculas:{data:row,error:null},anos_letivos:{data:{id:school,ano:2026},error:null}});
 const {resolveStaffAcademicEnrollment}=loader()('lib/aluno/academic-results.server.ts');
 assert.deepEqual(await resolveStaffAcademicEnrollment(c,school,actor,actor,2026),{id:actor,turmaId:school,year:2026});
 const steps=c.calls.find(([,table])=>table==='matriculas')[2].steps;
 for(const [field,value] of [['id',actor],['aluno_id',actor],['escola_id',school]])assert.ok(steps.some(([m,k,v])=>m==='eq'&&k===field&&v===value));
 assert.equal(await resolveStaffAcademicEnrollment(c,school,actor,actor,2025),null);
 row.turma.session_id=actor;
 await assert.rejects(resolveStaffAcademicEnrollment(c,school,actor,actor,2026),e=>e.status===503);
});
test('all staff dossiers use the shared results and the student portal reuses presentation only',()=>{
 const get=p=>fs.readFileSync(path.join(src,p),'utf8');
 assert.match(get('components/aluno/AlunoPerfilPage.tsx'),/slotNotas=\{gradesAccess\?<DossierAcademicResults/);
 assert.match(get('components/secretaria/command-center/CommandCenterStudentDossier.tsx'),/slotNotas=\{data.canReadGrades&&!notConfirmed\?<DossierAcademicResults/);
 assert.match(get('components/aluno/DossierAcademicResults.tsx'),/<AcademicAssessmentRows variant="table"/);
 const portal=get('components/aluno/academico/BoletimGradeGrid.tsx');
 assert.match(portal,/<AcademicAssessmentRows variant="list"/);
 assert.match(portal,/avaliacoes: locked \? \[\] : subject.avaliacoes/);
 assert.doesNotMatch(portal,/api\/secretaria|context:"staff"/);
});

test('Secretaria grade consultation uses a live exact school role, and denies revoked or unrelated sessions', async()=>{
 let membership={papel:'secretaria',roleAllowed:true};
 let verified=actor;
 const db={auth:{getUser:async()=>({data:{user:{id:verified}},error:null})}};
 const {readAcademicResultsAccess:read}=loader({
  '@/lib/auth/k12-school-authority':{readK12SchoolAuthority:async(client,user,tenant,roles)=>{
   assert.equal(client,db);assert.equal(user,actor);assert.equal(tenant,school);
   assert.ok(roles.includes('secretaria'));assert.ok(!roles.includes('professor'));return membership;
  }},
  '@/lib/institutional-access/authority.server':{readInstitutionalAuthority:async()=>{throw Error('staff must not depend on pedagogical capabilities')}}
 })('lib/aluno/academic-results.server.ts');
 for(const papel of ['secretaria','admin_secretaria','admin_secretario','secretaria_financeiro']){
  membership={papel,roleAllowed:true};assert.equal(await read(db,school,actor),'staff');
 }
 membership={papel:'professor',roleAllowed:true};assert.equal(await read(db,school,actor),null);
 membership={papel:'secretaria',roleAllowed:false};assert.equal(await read(db,school,actor),null);
 membership=null;assert.equal(await read(db,school,actor),null);
 verified=school;assert.equal(await read(db,school,actor),null);
});
test('Secretaria tuition page shares the operational portfolio with historical write protection and leaves grade entry intact',()=>{
 const get=p=>fs.readFileSync(path.join(src,p),'utf8');
 const page=get('app/escola/[id]/(portal)/secretaria/(portal-secretaria)/propinas/page.tsx');
 const guard=get('lib/secretaria/require-financial-read.ts');
 const client=get('app/escola/[id]/(portal)/financeiro/cobrancas/CarteiraCobrancasClient.tsx');
 const api=get('app/api/financeiro/carteira/route.ts');
 const count=get('lib/secretaria/dashboard-tuition-count.ts');
 const radar=get('app/escola/[id]/(portal)/secretaria/(portal-secretaria)/radar/page.tsx');
 assert.match(page,/const \{ escolaId, scope \} = await requireSecretariaFinancialContext\(id, year\)/);
 assert.match(page,/<CarteiraCobrancasClient[^>]*schoolId=\{escolaId\} readOnly=\{scope.status !== "ACTIVE"\}/);
 assert.match(radar,/const \{ escolaId, scope \} = await requireSecretariaFinancialContext\(id, year\)/);
 assert.match(radar,/<SistemaCobrancas key=\{escolaId \+ ":" \+ scope.id\}/);
 assert.match(guard,/resolveEscolaIdForUser\(supabase, user.id, escolaParam\)/);
 assert.match(guard,/requireRoleInSchool\(/);
 assert.match(guard,/if \(access.error \|\| !access.user\) return notFound\(\)/);
 assert.match(client,/schoolId \? "atrasado" : "todos"/);
 assert.match(client,/if \(schoolId\) params.set\("escola_id", schoolId\)/);
 assert.match(client,/if \(anoLetivoId\) params.set\("ano_letivo_id", anoLetivoId\)/);
 assert.match(client,/if \(readOnly\) return;/);
 assert.match(client,/\{!readOnly && cobranca\.modalPagamento\}/);
 assert.match(api,/vw_financeiro_carteira_alunos/);
 assert.match(api,/requestedEscolaId: escolaId/);
 assert.match(api,/\.eq\("escola_id", escolaId\)/);
 assert.match(api,/\.eq\("ano_letivo", academicYear\)/);
 assert.match(api,/\.eq\("status_financeiro", status\)/);
 assert.match(count,/\.eq\("status_financeiro", "atrasado"\)/);
 for (const reader of [page, guard, api, count, radar]) assert.doesNotMatch(reader,/\.insert\(|\.update\(|\.delete\(|service_role/);
 assert.match(get('lib/sidebarNav.ts'),/secretaria\/propinas", label: "Propinas"/);
 assert.match(get('app/secretaria/(portal-secretaria)/Dashboard.tsx'),/label="Lançar nota"/);
 const dossier=get('app/escola/[id]/(portal)/secretaria/(portal-secretaria)/alunos/[alunoId]/page.tsx');
 assert.match(dossier,/escolaId: id, searchParams/);
 assert.match(get('components/aluno/DossierTabs.tsx'),/requestedTab === "notas" && slotNotas/);
});

test('academic organization requires exact live role and capability, confirmed revision and scoped writer',()=>portalEnabled(async()=>{
 const c=client('diretor_pedagogico',[...oldPedagogicalCaps,'students.read']);
 const target='20000000-0000-4000-8000-000000000001', source='30000000-0000-4000-8000-000000000001';
 const original=c.rpc;
 let ready=true,stale=false;
 c.rpc=async(name,args)=>{
  if(!name.startsWith('klasse_class_organization_'))return original(name,args);
  c.calls.push([name,args]);
  if(name==='klasse_class_organization_ready_v1')return {data:ready,error:null};
  if(name==='klasse_class_organization_preview_v1')return {data:{ok:true,allow:true,revision:'a'.repeat(32),total:1},error:null};
  if(name==='klasse_class_organization_history_v1')return {data:{ok:true,has_more:false,items:[{id:source,created_at:'2026-12-28T00:00:00Z',source_name:'Origem',target_name:'Destino',note_count:1,notes:[{discipline:'História',component:'NPT',term:1,value:15,exempt:false,mapping:{private:true}}],result:{financeiro:5}}],financeiro:[5]},error:null};
  if(name==='klasse_class_organization_apply_v1')return stale?{data:null,error:{code:'PT409'}}:{data:{transferred:1,target_turma_id:target,matricula_id:actor},error:null};
  throw Error('unexpected writer');
 };
 const route=api(c,'app/api/escolas/[id]/academico/organizacao-turmas/route.ts',{'@/lib/supabaseServer':{supabaseServer:async()=>c}});
 const options={params:Promise.resolve({id:school})};
 const url='https://example.invalid/api/academic?kind=individual&year='+school+'&student='+actor+'&target='+target;
 const read=()=>route.GET(new Request(url),options);
 const history=()=>route.GET(new Request('https://example.invalid/api/academic?history=1&year='+school+'&student='+actor),options);
 const body={action:'transfer',year:school,student:actor,source,target,kind:'individual',revision:'a'.repeat(32),reason:'Correcção da turma',confirm:false};
 const write=(x=body)=>route.POST(new Request(url,{method:'POST',body:JSON.stringify(x)}),options);
 assert.equal((await read()).status,200);
 const archive=await history();assert.equal(archive.status,200);
 assert.equal(archive.body.items[0].notes[0].value,15);
 assert.equal(archive.body.items[0].notes[0].mapping,undefined);
 assert.equal(archive.body.items[0].result,undefined);assert.equal(archive.body.financeiro,undefined);
 const hargs=c.calls.find(x=>x[0]==='klasse_class_organization_history_v1')[1];
 assert.equal(hargs.p_school,school);assert.equal(hargs.p_student,actor);assert.equal(hargs.p_year,school);
 assert.equal((await write({...body,revision:'bad'})).status,400);
 assert.equal(c.calls.filter(x=>x[0]==='klasse_class_organization_apply_v1').length,0);
 let response=await write();assert.equal(response.status,200);assert.equal(response.body.transferred,1);
 const args=c.calls.find(x=>x[0]==='klasse_class_organization_apply_v1')[1];
 assert.equal(args.p_school,school);assert.equal(args.p_source,source);assert.equal(args.p_target,target);assert.equal(args.p_revision,body.revision);
 stale=true;assert.equal((await write()).status,409);
 ready=false;assert.equal((await write()).status,503);
 c.state.revoked=true;assert.equal((await read()).status,403);
 c.state.revoked=false;stale=false;ready=true;
 c.state.role='admin_financeiro';c.state.portal='operacoes';assert.equal((await write()).status,200);
 c.state.portal='financeiro';assert.equal((await write()).status,403);
 c.state.role='secretaria';c.state.portal='secretaria';assert.equal((await write()).status,200);assert.equal((await history()).status,200);
 c.state.role='admin';c.state.portal='admin';assert.equal((await write()).status,200);
 c.state.role='diretor';c.state.portal='admin';c.state.caps=['dashboard.read','academic.summary','curriculum.read','curriculum.manage','classes.read','teachers.read','teachers.assign','classes.create','classes.edit'];
 assert.equal((await write()).status,200);
 c.state.caps=['dashboard.read','academic.summary','curriculum.read','curriculum.manage'];assert.equal((await write()).status,403);
 c.state.caps=undefined;
 c.state.role='financeiro';c.state.portal='financeiro';assert.equal((await write()).status,403);
 c.state.role='professor';assert.equal((await write()).status,403);assert.equal((await history()).status,403);
 c.state.role='secretaria';c.state.portal='secretaria';c.state.wrongSchool=true;assert.equal((await write()).status,403);
 assert.ok(!c.calls.some(x=>x[0]==='from'));
}));
