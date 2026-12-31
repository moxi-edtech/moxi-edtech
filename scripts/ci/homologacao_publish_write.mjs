import {opaqueStagePublicKey, verifyOpaqueStagePublicKey} from "./stage-public-key.mjs";
// Publication certification, permanently isolated X/Y fixtures in Alfa.
// A normal published baseline is established once. Each run changes it via
// the real Secretaria UI, then restores the same effective boards via the
// canonical publisher and immediate shared-lesson separation. History is kept.
import {pathToFileURL} from "node:url";
import path from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {APP,DB,SCHOOLS,parseAccounts,safeHeaders} from "./homologacao_qa.mjs";
import {SCENARIOS,StageRead,browserSession,closeBrowserSession,createClass,versions,lookup,assertEmpty,valid45} from "./homologacao_joint_write.mjs";
import {openFixtureBoard,qaPhase} from "./homologacao_draft_write.mjs";
export const F={...SCENARIOS.alfa,teacher:"08310000-0000-4000-8000-000000000104",teacherProfile:"d95db246-d4d5-4452-bb68-d92d66b3d7de",anchor:{...SCENARIOS.alfa.anchor,letter:"X",code:"CEJ-11-M-X"},target:{...SCENARIOS.alfa.target,letter:"Y",code:"CCH-11-M-Y"}};
const slot=n=>"08600000-0000-4000-8000-000000001"+n;
export const PLAN={anchor:[slot(131),slot(132),slot(133)],target:[slot(141),slot(142),slot(143)],temporary:slot(134)};
const allSlots=[...PLAN.anchor,...PLAN.target,PLAN.temporary];
const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,REV=/^[a-f0-9]{32}$/;
const valid=x=>typeof x==="string"&&ID.test(x);
const canon=x=>x===null||typeof x!=="object"?x:Array.isArray(x)?x.map(canon):Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])]));
const same=(a,b)=>JSON.stringify(canon(a))===JSON.stringify(canon(b));
class Qa extends Error{constructor(code){super(code);this.code=code;}}
const need=(v,code)=>{if(!v)throw new Qa(code);};
const board="/api/escolas/"+F.school_id+"/horarios/quadro",joint="/api/escolas/"+F.school_id+"/horarios/aulas-partilhadas";
const assign=t=>"/api/escolas/"+F.school_id+"/turmas/"+t+"/atribuir-professor";
const readPath=t=>board+"?"+new URLSearchParams({editor:"1",turma_id:t,ano_letivo_id:F.year});
const groupPath=(a,b)=>joint+"?"+new URLSearchParams({ano_letivo_id:F.year,turma_origem_id:a,turma_par_id:b,disciplina_id:F.subject});
const draftPath=t=>joint+"?"+new URLSearchParams({acao:"rascunho",turma_id:t,ano_letivo_id:F.year});
const item=(s,link=null)=>({slot_id:s,disciplina_id:F.subject,professor_id:F.teacher,sala_id:null,aula_conjunta_turma_id:link});
export const normalItems=k=>PLAN[k].map(s=>item(s));
const movedItems=[PLAN.temporary,...PLAN.anchor.slice(1)].map(s=>item(s));
const business=list=>list.map(x=>item(x.slot_id,x.aula_conjunta_turma_id??null)).sort((a,b)=>a.slot_id.localeCompare(b.slot_id));
const exactItems=(got,want)=>Array.isArray(got)&&got.every(x=>x.disciplina_id===F.subject&&x.professor_id===F.teacher&&x.sala_id==null)&&same(business(got),business(want));
const key=(ids,t)=>t===ids.anchor?"anchor":t===ids.target?"target":null;
export function allowed(scope,method,url,body,intent){
 try{
  if(!scope||scope.school!==F.school_id||!valid(scope.actor)||!valid(scope.ids?.anchor)||!valid(scope.ids?.target)||scope.ids.anchor===scope.ids.target||!intent||intent.used||intent.method!==method||intent.url!==url||!same(intent.body,body))return false;
  const u=new URL(url);if(u.origin!==APP||u.username||u.password||u.hash)return false;
  const ids=[scope.ids.anchor,scope.ids.target],b=body??{};
  if(scope.role==="admin_escola"&&scope.actor===F.admin){
   if(method==="POST"&&ids.some(t=>u.href===APP+assign(t))){const t=ids.find(t=>u.href===APP+assign(t));return same(b,{curso_matriz_id:t===scope.ids.anchor?F.anchorMatrix:F.targetMatrix,professor_id:F.teacher});}
   if(method==="DELETE"&&u.pathname===board){const q=u.searchParams,t=q.get("turma_id"),v=q.get("versao_id");return q.size===3&&ids.includes(t)&&valid(v)&&scope.draftIds.get(t)===v&&q.get("ano_letivo_id")===F.year&&body===undefined;}
   return false;
  }
  if(scope.role!=="secretaria"||method!=="POST"||u.search||b.expected_actor_id!==scope.actor||b.expected_school_id!==scope.school||b.ano_letivo_id!==F.year)return false;
  if(u.pathname===board){
   const k=key(scope.ids,b.turma_id);return !!k&&["draft","publish"].includes(b.mode)&&REV.test(b.expected_revision)&&
    (exactItems(b.items,normalItems(k))||k==="anchor"&&exactItems(b.items,movedItems))&&b.items.every(x=>Object.keys(x).length===5)&&Object.keys(b).length===7;
  }
  if(u.pathname!==joint)return false;
  if(b.acao==="rascunho_juntar")return scope.phase==="join"&&b.turma_id===scope.ids.anchor&&b.disciplina_id===F.subject&&PLAN.anchor.includes(b.slot_id)&&b.sala_id===null&&Object.keys(b.revisoes??{}).length===2&&ids.every(t=>REV.test(b.revisoes[t]))&&b.turmas?.length===1&&b.turmas[0].turma_id===scope.ids.target&&PLAN.target.includes(b.turmas[0].from_slot_id);
  if(b.acao==="rascunho_publicar")return scope.phase==="joint-publish"&&b.turma_id===scope.ids.anchor&&Object.keys(b.revisoes??{}).length===2&&ids.every(t=>REV.test(b.revisoes[t]))&&Object.keys(b).length===6;
  if(b.acao==="separate")return scope.phase==="restore-group"&&valid(scope.groupId)&&b.grupo_id===scope.groupId&&b.turma_origem_id===scope.ids.anchor&&b.turma_par_id===scope.ids.target&&b.disciplina_id===F.subject&&REV.test(b.revisao_origem)&&REV.test(b.revisao_par)&&b.revisoes?.[scope.ids.anchor]===b.revisao_origem&&b.revisoes?.[scope.ids.target]===b.revisao_par&&Object.keys(b.revisoes).length===2&&b.data_efectiva===undefined&&Array.isArray(scope.restorePairs)&&scope.restorePairs.length>0&&scope.restorePairs.every(pair=>PLAN.anchor.includes(pair.primary_slot_id)&&pair.secondary_slot_id===PLAN.target[PLAN.anchor.indexOf(pair.primary_slot_id)])&&same(b.tempos,scope.restorePairs);
  return false;
 }catch{return false;}
}
// Describe mismatched intent without exposing request values, IDs, revisions or tokens.
export function intentDiagnostic(scope, actual, expected, used=false){
 const a=actual&&typeof actual==="object"&&!Array.isArray(actual)?actual:{};
 const e=expected&&typeof expected==="object"&&!Array.isArray(expected)?expected:{};
 const fields=["acao","turma_id","ano_letivo_id","expected_actor_id","expected_school_id","disciplina_id","slot_id","sala_id","turmas","revisoes","mode","items","expected_revision"];
 return {used, keyCount:Object.keys(a).length, expectedKeyCount:Object.keys(e).length,
  mismatched:fields.filter(k=>!same(a[k],e[k])),
  unexpectedKeyCount:Object.keys(a).filter(k=>!fields.includes(k)).length,
  actualJoinType:["rascunho_juntar","rascunho_publicar","join","rascunho_separar"].includes(a.acao)?a.acao:"other",
  fromIndex:a.turmas?.length===1?PLAN.target.indexOf(a.turmas[0]?.from_slot_id):-1,
  fromIsNull:a.turmas?.length===1&&a.turmas[0]?.from_slot_id===null,
  expectedFromIndex:e.turmas?.length===1?PLAN.target.indexOf(e.turmas[0]?.from_slot_id):-1,
  revisionsCount:Object.keys(a.revisoes??{}).length,
  anchorRevisionMatches:!!scope.ids?.anchor&&a.revisoes?.[scope.ids.anchor]===e.revisoes?.[scope.ids.anchor],
  targetRevisionMatches:!!scope.ids?.target&&a.revisoes?.[scope.ids.target]===e.revisoes?.[scope.ids.target]};
}
function validate(e){
 need(e.GITHUB_REPOSITORY==="moxi-edtech/moxi-edtech"&&e.GITHUB_REF==="refs/heads/main"&&e.GITHUB_EVENT_NAME==="workflow_dispatch"&&e.KLASSE_CF_TARGET==="homologacao"&&e.CONFIRM_PUBLISH_WRITE==="true","WRONG_QA_CONTEXT");
 need(!e.CLOUDFLARE_API_TOKEN&&!e.STAGE_CF_API_TOKEN&&!e.SUPABASE_SERVICE_ROLE_KEY,"PRIVILEGED_CREDENTIAL");
 const publicKey=e.QA_PUBLIC_SUPABASE_KEY;if(!opaqueStagePublicKey(publicKey)){let c;try{c=JSON.parse(Buffer.from(publicKey.split(".")[1],"base64url").toString("utf8"));}catch{throw new Qa("INVALID_STAGE_KEY");}
 need(c.role==="anon"&&c.ref==="hjmcxqchhqrjxdwrootk"&&c.exp>Date.now()/1000,"WRONG_STAGE_KEY_OR_ACCESS");}
 need(e.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID&&e.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET,"WRONG_STAGE_KEY_OR_ACCESS");
 return {publicKey,accounts:parseAccounts(e.KLASSE_QA_ACCOUNTS_JSON)};
}
async function reply(res,code){try{const b=await res.json().catch(()=>null);need(res.status()===200&&b?.ok===true,code+"_HTTP_"+res.status());return b;}finally{await res.dispose();}}
async function read(s,access,t,kind="board"){
 need(key(s.ids,t),"NOT_TEST_CLASS");const relative=kind==="board"?readPath(t):kind==="draft"?draftPath(t):groupPath(s.ids.anchor,s.ids.target);
 const b=await reply(await s.context.request.get(APP+relative,{headers:access,maxRedirects:0,timeout:30000,failOnStatusCode:false}),"READ_"+kind.toUpperCase());
 const v=b.data;need(v&&typeof v==="object","INVALID_READ");
 if(kind==="board")need(v.school_id===F.school_id&&valid(v.actor_id)&&REV.test(v.revision)&&Array.isArray(v.items),"EDITOR_SCOPE");
 return v;
}
async function actor(reader,s,access){
 const v=await read(s,access,s.ids.anchor);
 const m=await reader.read("escola_users","user_id,papel,escola_id",{user_id:"eq."+v.actor_id,papel:"eq."+s.role});
 need(m.length===1&&m[0].escola_id===F.school_id,"MEMBERSHIP_SCOPE");
 s.scope={school:F.school_id,actor:v.actor_id,role:s.role,ids:s.ids,draftIds:new Map(),phase:null,groupId:null};
}
async function api(s,access,method,relative,b){
 const url=APP+relative,intent={url,method,body:b,used:false};
 need(allowed(s.scope,method,url,b,intent),"UNAPPROVED_MUTATION");intent.used=true;
 return reply(await s.context.request.fetch(url,{method,headers:access,...(b===undefined?{}:{data:b}),maxRedirects:0,timeout:60000,failOnStatusCode:false}),"WRITE");
}
function boardBody(s,t,snap,items,mode){return {turma_id:t,ano_letivo_id:F.year,expected_revision:snap.revision,expected_actor_id:s.scope.actor,expected_school_id:F.school_id,items,mode};}
async function saveDraft(s,access,t,items){const before=await read(s,access,t);await api(s,access,"POST",board,boardBody(s,t,before,items,"draft"));const after=await read(s,access,t);need(after.official_id===before.official_id&&valid(after.draft_id)&&exactItems(after.items,items),"DRAFT_OR_OFFICIAL_CHANGED");return after;}
async function open(s,t){return openFixtureBoard(s,t,F);}
async function uiWrite(s,access,relative,b,click){
 const url=APP+relative,intent={method:"POST",url,body:b,used:false};let rejected=false;
 const handler=async route=>{const req=route.request();if(req.method()!=="POST")return route.fallback();let data;try{data=req.postDataJSON();}catch{data=null;}
 if(!allowed(s.scope,req.method(),req.url(),data,intent)){rejected=true;console.error("QA_INTENT_DIFFERENCE "+JSON.stringify(intentDiagnostic(s.scope,data,b,intent.used)));return route.abort("blockedbyclient");}
 intent.used=true;return route.continue({headers:safeHeaders(req.headers(),"access",access)});};
 await s.context.route(url,handler);
 try{const [r]=await Promise.all([s.page.waitForResponse(r=>r.url()===url&&r.request().method()==="POST",{timeout:35000}),click()]);
 need(!rejected&&intent.used&&r.status()===200,"UI_PUBLISH_HTTP_"+r.status());const result=await r.json().catch(()=>null);need(result?.ok===true,"UI_WRITE_UNCONFIRMED");}
 catch(e){if(rejected)throw new Qa("UI_WRITE_INTENT_MISMATCH");throw e;}
 finally{await s.context.unroute(url,handler);}
}
async function uiPublish(s,access,t,body,jointMode=false,openEditor=null){
 const editor=openEditor??await open(s,t);
 await qaPhase("PUBLISH_OPEN_CONFIRM",()=>editor.getByRole("button",{name:/^(Publicar|Republicar) horário$/}).click());
 const modal=s.page.getByRole("dialog").filter({hasText:"Publicar horário?"}).last();
 await qaPhase("PUBLISH_CONFIRM_VISIBLE",()=>modal.waitFor({timeout:20000}));
 if(jointMode)need(/Também sai:[\s\S]*Turma Y/i.test(await modal.innerText()),"JOINT_PUBLICATION_WARNING_MISSING");
 await qaPhase(jointMode?"JOINT_PUBLISH_CONFIRM":"NORMAL_PUBLISH_CONFIRM",()=>uiWrite(s,access,jointMode?joint:board,body,()=>modal.getByRole("button",{name:"Publicar horário",exact:true}).click()));
}
async function official(reader,t,expected){
 const rows=await versions(reader,t);const active=rows.filter(v=>v.status==="publicada");
 need(active.length===1&&rows.filter(v=>v.status==="draft").length===0&&exactItems(active[0].items,expected),"OFFICIAL_PLAN_DRIFT");return active[0].id;
}
async function seedNormal(s,reader,access,k){
 const t=s.ids[k],normal=normalItems(k);const snap=await read(s,access,t);
 if(snap.official_id){await official(reader,t,normal);return;}
 need(!snap.draft_id&&!snap.items.length,"EMPTY_BASELINE_REQUIRED");
 const draft=await saveDraft(s,access,t,normal);
 await uiPublish(s,access,t,boardBody(s,t,draft,draft.items,"publish"));await official(reader,t,normal);
}
async function fixture(browser,reader,school,access){
 const admin=await browserSession(browser,F,school,"admin_escola",access);
 try{
  let ids={anchor:await lookup(reader,F,F.anchor),target:await lookup(reader,F,F.target)};
  need((ids.anchor===null)===(ids.target===null),"PARTIAL_PUBLICATION_FIXTURE");
  if(!ids.anchor){ids.anchor=await createClass(admin,reader,F,F.anchor,access);ids.target=await createClass(admin,reader,F,F.target,access);}
  admin.ids=ids;await actor(reader,admin,access);
  const teacher=await reader.read("professores","id,profile_id",{id:"eq."+F.teacher});need(teacher.length===1&&teacher[0].profile_id===F.teacherProfile,"QA_PUBLICATION_TEACHER_CHANGED");
  const slots=await reader.read("horario_slots","id,turno_id,dia_semana,ordem,inicio,fim,retired_at,is_intervalo",{id:"in.("+allSlots.join(",")+")"});
  need(slots.length===allSlots.length&&slots.every(valid45),"PUBLICATION_SLOT_DRIFT");
  // Other classes must not occupy any certification time. Archived history is ignored.
  const exclusion="not.in.("+Object.values(ids).join(",")+")";
  const allV=await reader.read("horario_versoes","id,turma_id,status",{turma_id:exclusion,status:"in.(publicada,draft)"});
  const allQ=allV.length?await reader.read("quadro_horarios","id,turma_id,versao_id,slot_id",{turma_id:exclusion,versao_id:"in.("+allV.map(x=>x.id).join(",")+")"}):[];
  const grid=await reader.read("horario_slots","id,dia_semana,inicio,fim");
  const byId=new Map(grid.map(s=>[s.id,s]));
  need(allQ.every(q=>{const z=byId.get(q.slot_id);return z&&!slots.some(p=>p.dia_semana===z.dia_semana&&p.inicio<z.fim&&z.inicio<p.fim);}),"PUBLICATION_TIME_ALREADY_USED");
  const assigned=await reader.read("turma_disciplinas","turma_id,curso_matriz_id,professor_id",{professor_id:"eq."+F.teacher});
  need(assigned.filter(x=>!Object.values(ids).includes(x.turma_id)).length===2&&assigned.length<=4,"QA_PUBLICATION_TEACHER_SCOPE_CHANGED");
  for(const [k,t] of Object.entries(ids)){
   const offers=await assertEmpty(reader,F,t,F[k]),owners=offers.filter(x=>x.professor_id!==null),matrix=k==="anchor"?F.anchorMatrix:F.targetMatrix;
   if(owners.length===0){need((await versions(reader,t)).length===0,"UNOWNED_FIXTURE_HAS_HISTORY");await api(admin,access,"POST",assign(t),{curso_matriz_id:matrix,professor_id:F.teacher});}
   else need(owners.length===1&&owners[0].curso_matriz_id===matrix&&owners[0].professor_id===F.teacher,"PUBLICATION_ASSIGNMENT_DRIFT");
  }
  const external=await outside(reader,ids);
  return {admin,ids,external};
 }catch(e){await closeBrowserSession(admin.context,access);throw e;}
}
async function outside(reader,ids){
 const other=x=>!Object.values(ids).includes(x.turma_id);
 const exclusion="not.in.("+Object.values(ids).join(",")+")";
 const [v,q,td]=await Promise.all([reader.read("horario_versoes","id,turma_id,status",{turma_id:exclusion}),reader.read("quadro_horarios","id,turma_id,versao_id,slot_id,disciplina_id,professor_id,sala_id,aula_conjunta_turma_id",{turma_id:exclusion}),reader.read("turma_disciplinas","id,turma_id,curso_matriz_id,professor_id",{professor_id:"eq."+F.teacher,turma_id:exclusion})]);
 return [v,q,td].map(rows=>rows.filter(other).sort((a,b)=>a.id.localeCompare(b.id)));
}
async function normalTest(s,reader,access){
 const a=s.ids.anchor,baseline=await official(reader,a,normalItems("anchor"));
 const draft=await saveDraft(s,access,a,movedItems);
 need(draft.official_id===baseline,"BASELINE_CHANGED_WHILE_DRAFT");
 await uiPublish(s,access,a,boardBody(s,a,draft,draft.items,"publish"));need(await official(reader,a,movedItems)!==baseline,"NORMAL_PUBLISH_VERSION_UNCHANGED");
 console.log("PASS secretaria normal-draft-publication");
 const restored=await saveDraft(s,access,a,normalItems("anchor"));await uiPublish(s,access,a,boardBody(s,a,restored,restored.items,"publish"));await official(reader,a,normalItems("anchor"));
 console.log("PASS normal-publication-baseline-restored");
}
function revisions(s,a,b){return {[s.ids.anchor]:a.revision,[s.ids.target]:b.revision};}
function validateGroupScope(s,g){
 const a=s.ids.anchor,b=s.ids.target;
 need(valid(g?.group_id)&&g.subject_id===F.subject&&g.professor_id===F.teacher&&g.room_id===null&&g.members?.length===2&&g.members.every(m=>[a,b].includes(m.turma_id)&&!m.left_at)&&[a,b].every(t=>g.members.some(m=>m.turma_id===t)),"GROUP_SCOPE_CHANGED");
 const times=g.slots?.filter(z=>z.turma_id===a).map(z=>z.slot_id).sort()??[];
 need(times.length>=1&&times.length<=3&&new Set(times).size===times.length&&times.every(t=>PLAN.anchor.includes(t))&&g.slots.length===times.length*2&&same(g.slots.filter(z=>z.turma_id===b).map(z=>z.slot_id).sort(),times),"GROUP_OCCURRENCE_DRIFT");
 return times;
}
function assertJointGroup(s,g){need(same(validateGroupScope(s,g),PLAN.anchor.slice().sort()),"JOINT_THREE_TIMES_REQUIRED");}
async function jointTest(s,reader,access){
 const a=s.ids.anchor,b=s.ids.target,beforeA=await official(reader,a,normalItems("anchor")),beforeB=await official(reader,b,normalItems("target"));
 await saveDraft(s,access,a,normalItems("anchor"));
 s.scope.phase="join";
 // One slot-driven editing session: the production panel reloads this editor
 // after a successful join. Do not reload the entire roster between slots.
 const editor=await open(s,a);
 await qaPhase("JOINT_DAY_MODE",()=>editor.getByRole("button",{name:"Por dia",exact:true}).click());
 await qaPhase("JOINT_WEDNESDAY",()=>editor.getByRole("button",{name:"Quarta",exact:true}).click());
 for(const [i,slotId] of PLAN.anchor.entries()){
  const sa=await read(s,access,a),sb=await read(s,access,b);
  const originHours=["07:30","08:20","09:10"],endHours=["08:15","09:05","09:55"];
  const cell=editor.getByRole("group",{name:new RegExp("Quarta.*"+originHours[i]+".*"+endHours[i]+".*História")});
  await qaPhase("JOINT_OPEN",()=>cell.getByRole("button",{name:"Juntar com outra turma",exact:true}).click());
  const panel=editor.getByRole("region",{name:"Juntar com outra turma",exact:true});
  await qaPhase("JOINT_PEER_SELECT",()=>panel.getByRole("checkbox",{name:/(?=.*Turma Y\b)(?=.*Ciências Humanas)/i}).check());
  const from=sb.items.find(x=>PLAN.target.includes(x.slot_id)&&!x.aula_conjunta_turma_id)?.slot_id;
  need(from===PLAN.target[i],"UNEXPECTED_PEER_MOVE_ORDER");
  const body={acao:"rascunho_juntar",expected_actor_id:s.scope.actor,expected_school_id:F.school_id,ano_letivo_id:F.year,turma_id:a,disciplina_id:F.subject,slot_id:slotId,sala_id:null,turmas:[{turma_id:b,from_slot_id:from}],revisoes:revisions(s,sa,sb)};
  console.log("QA_PHASE JOINT_DRAFT_SAVE_"+(i+1)+" START");
  await qaPhase("JOINT_DRAFT_SAVE",()=>uiWrite(s,access,joint,body,()=>panel.getByRole("button",{name:"Juntar",exact:true}).click()));
  await qaPhase("JOINT_PANEL_CLOSED",()=>panel.waitFor({state:"hidden",timeout:30000}));
  const joined=await read(s,access,a,"draft");
  need(joined.links.length===i+1&&PLAN.anchor.slice(0,i+1).every(slot=>joined.links.some(link=>link.slot_id===slot&&link.turma_id===b)),"JOINT_TIME_NOT_PERSISTED");
  console.log("PASS joint-draft-time-"+(i+1));
 }
 const sa=await read(s,access,a),sb=await read(s,access,b);
 need(sa.official_id===beforeA&&sb.official_id===beforeB&&sa.draft_id&&sb.draft_id,"DRAFT_JOIN_CHANGED_OFFICIAL");
 const draft=await read(s,access,a,"draft");
 need(draft.links.length===3&&draft.links.every(x=>x.turma_id===b&&PLAN.anchor.includes(x.slot_id))&&draft.publicar.length===2&&same(draft.revisoes,revisions(s,sa,sb)),"JOINT_PUBLICATION_SCOPE");
 s.scope.phase="joint-publish";
 console.log("QA_PHASE JOINT_PUBLISH START");
 await uiPublish(s,access,a,{acao:"rascunho_publicar",expected_actor_id:s.scope.actor,expected_school_id:F.school_id,ano_letivo_id:F.year,turma_id:a,revisoes:revisions(s,sa,sb)},true,editor);
 const va=await read(s,access,a),vb=await read(s,access,b);
 need(va.official_id&&vb.official_id&&va.official_id!==beforeA&&vb.official_id!==beforeB&&!va.draft_id&&!vb.draft_id,"TWO_OFFICIALS_NOT_PERSISTED");
 const g=(await read(s,access,a,"group")).group;assertJointGroup(s,g);
 const expectedA=PLAN.anchor.map(x=>item(x,g.primary_turma_id===a?null:b)),expectedB=PLAN.anchor.map(x=>item(x,g.primary_turma_id===b?null:a));
 await official(reader,a,expectedA);await official(reader,b,expectedB);
 console.log("PASS secretaria joint-draft-publication two-officials six-slots");
}
async function restore(s,reader,access,admin){
 const a=s.ids.anchor,b=s.ids.target;
 // First discard only a test-owned draft if a failure predated publication.
 for(const t of [a,b]){
  const snap=await read(s,access,t);
  if(snap.draft_id){
   need(snap.items.every(i=>i.disciplina_id===F.subject&&i.professor_id===F.teacher&&allSlots.includes(i.slot_id)&&(i.aula_conjunta_turma_id==null||[a,b].includes(i.aula_conjunta_turma_id))),"UNEXPECTED_DRAFT_STOP");
   admin.scope.draftIds.set(t,snap.draft_id);await api(admin,access,"DELETE",board+"?"+new URLSearchParams({turma_id:t,versao_id:snap.draft_id,ano_letivo_id:F.year}),undefined);
  }
 }
 const group=(await read(s,access,a,"group")).group;
 if(group){
  const activeTimes=validateGroupScope(s,group);
  const sa=await read(s,access,a),sb=await read(s,access,b);
  s.scope.phase="restore-group";s.scope.groupId=group.group_id;s.scope.restorePairs=activeTimes.map(z=>({primary_slot_id:z,secondary_slot_id:PLAN.target[PLAN.anchor.indexOf(z)]}));
  const payload={acao:"separate",grupo_id:group.group_id,expected_actor_id:s.scope.actor,expected_school_id:F.school_id,ano_letivo_id:F.year,turma_origem_id:a,turma_par_id:b,disciplina_id:F.subject,revisao_origem:sa.revision,revisao_par:sb.revision,revisoes:revisions(s,sa,sb),tempos:s.scope.restorePairs};
  // Omit effective date: canonical writer performs immediate separation, never a scheduled future one.
  const receipt=await api(s,access,"POST",joint,payload);need(receipt.data?.separation_pending===false,"RESTORATION_NOT_IMMEDIATE");
 }
 need(!(await read(s,access,a,"group")).group,"ACTIVE_JOINT_NOT_RESTORED");
 for(const [k,t] of Object.entries(s.ids)){
  const snap=await read(s,access,t),normal=normalItems(k);
  if(!snap.official_id){await seedNormal(s,reader,access,k);continue;}
  if(!exactItems(snap.items,normal)){
   need(snap.items.length===3&&snap.items.every(i=>i.disciplina_id===F.subject&&i.professor_id===F.teacher&&i.sala_id==null&&i.aula_conjunta_turma_id==null&&allSlots.includes(i.slot_id)),"UNKNOWN_OFFICIAL_STOP");
   const draft=await saveDraft(s,access,t,normal);await uiPublish(s,access,t,boardBody(s,t,draft,draft.items,"publish"));
  }
  await official(reader,t,normal);
 }
 need(!(await read(s,access,a,"group")).group,"ACTIVE_GROUP_REMAINS");
 console.log("PASS restored two independent published boards; no drafts; audit history retained");
}
async function main(){
 const env=validate(process.env),school=env.accounts.alfa,access={"cf-access-client-id":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,"cf-access-client-secret":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET};
 for(const k of ["DEBUG","PWDEBUG","KLASSE_QA_ACCOUNTS_JSON","QA_PUBLIC_SUPABASE_KEY","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET"])delete process.env[k];
 const {chromium}=await import(pathToFileURL(path.join(process.env.RUNNER_TEMP,"klasse-qa/node_modules/playwright/index.mjs")).href);
 const browser=await chromium.launch({headless:true,env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(?:TOKEN|SECRET|PASSWORD|CREDENTIAL|KEY)$/i.test(k)))});
 await verifyOpaqueStagePublicKey(env.publicKey);
 const reader=new StageRead(F,env.publicKey);let fx,s,baselineReady=false;
 try{
  await reader.login(school.accounts.admin_escola);await sleep(16000);fx=await fixture(browser,reader,school,access);await sleep(16000);
  s=await browserSession(browser,F,school,"secretaria",access);s.ids=fx.ids;await actor(reader,s,access);
  need(!(await read(s,access,s.ids.anchor,"group")).group,"EXISTING_ACTIVE_GROUP_STOP");
  for(const [k,t] of Object.entries(s.ids)){const snap=await read(s,access,t);if(snap.official_id)await official(reader,t,normalItems(k));else need(!snap.draft_id&&!snap.items.length,"INITIAL_FIXTURE_NOT_EMPTY");}
  baselineReady=true;
  await qaPhase("SEED_ANCHOR",()=>seedNormal(s,reader,access,"anchor"));console.log("PASS anchor-normal-baseline");
  await qaPhase("SEED_TARGET",()=>seedNormal(s,reader,access,"target"));console.log("PASS target-normal-baseline");
  await normalTest(s,reader,access);await jointTest(s,reader,access);
 }finally{
  try{
   if(baselineReady){await restore(s,reader,access,fx.admin);need(same(await outside(reader,fx.ids),fx.external),"OUTSIDE_FIXTURE_CHANGED");console.log("PASS outside fixture unchanged");}
  }finally{if(s)await closeBrowserSession(s.context,access);if(fx)await closeBrowserSession(fx.admin.context,access);await reader.close().catch(()=>{});await browser.close();}
 }
 console.log("Publication browser QA: normal + joint + restoration PASS");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error("Publication QA stopped: "+(typeof e?.code==="string"&&/^[A-Z0-9_]+$/.test(e.code)?e.code:"SAFE_STOP_TRANSPORT_OR_UI"));process.exitCode=1;});
