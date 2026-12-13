import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {pedagogicalCourseInstallSchema,officialCoursePreviewSchema,preparePedagogicalCourseInstall,confirmPedagogicalCourseInstall,fetchOfficialCoursePreview,installPedagogicalCourse,PedagogicalCourseInstallError} from "../../src/lib/academico/pedagogical-course-install";
import {readLatestCurriculumStatusPages,type CurriculumStatusRow} from "../../src/lib/academico/curriculum-status-pages";
const source=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
const school="00000000-0000-4000-8000-000000000001",year="20000000-0000-4000-8000-000000000001",course="30000000-0000-4000-8000-000000000001",offering="50000000-0000-4000-8000-000000000001";
const preview=officialCoursePreviewSchema.parse({presetKey:"tec_comunicacao_social",label:"Comunicação Social",yearId:year,classes:["12ª Classe","13ª Classe"],subjects:[{id:course,name:"Comunicação",grade:"12ª Classe",hours:4},{id:offering,name:"Projecto",grade:"13ª Classe",hours:6}]});
const input=preparePedagogicalCourseInstall(preview,["13ª Classe"])!;
const result={ok:true,presetKey:preview.presetKey,ano_letivo_id:year,offering_id:offering,applied:{curso_id:course,status:"draft"}};
test("official install uses exact selected catalogue grades, no inferred range or custom writes",()=>{
 assert.deepEqual(input,{mode:"pedagogical_draft",presetKey:preview.presetKey,ano_letivo_id:year,classes:["13ª Classe"]});
 for(const classes of [[],["10ª Classe"],["13ª Classe","13ª Classe"]])assert.equal(preparePedagogicalCourseInstall(preview,classes),null);
 for(const extra of [{options:{autoPublish:true}},{customData:{label:"Outro"}},{advancedConfig:{classes:["12ª Classe"]}},{schoolId:school},{generateTurmas:true}])assert.equal(pedagogicalCourseInstallSchema.safeParse({...input,...extra}).success,false);
});
test("atomic confirmation requires official offering, exact year, preset and draft",()=>{
 assert.deepEqual(confirmPedagogicalCourseInstall(result,input),result);
 for(const wrong of [{...result,offering_id:null},{...result,ano_letivo_id:school},{...result,presetKey:"esg_ciclo1"},{...result,applied:{...result.applied,status:"published"}},{...result,ok:false}])assert.equal(confirmPedagogicalCourseInstall(wrong,input),null);
});
test("preview is bound to school, year and model",async()=>{
 const request=(async(url:RequestInfo|URL,init?:RequestInit)=>{
  const parsed=new URL(String(url),"https://example.invalid");
  assert.equal(parsed.pathname,"/api/escola/"+school+"/admin/curriculo/install-preset");
  assert.equal(parsed.searchParams.get("ano_letivo_id"),year);assert.equal(parsed.searchParams.get("presetKey"),preview.presetKey);assert.equal(init?.cache,"no-store");
  return Response.json({ok:true,data:preview});
 }) as typeof fetch;
 assert.deepEqual(await fetchOfficialCoursePreview(school,preview.presetKey,year,undefined,request),preview);
 await assert.rejects(fetchOfficialCoursePreview(school,preview.presetKey,year,undefined,(async()=>Response.json({ok:true,data:{...preview,yearId:school}})) as typeof fetch));
});
test("one POST, no automatic retry; conflict or uncertain result requires refresh",async()=>{
 let calls=0;
 const request=(async(url:RequestInfo|URL,init?:RequestInit)=>{
  calls++;assert.equal(String(url),"/api/escola/"+school+"/admin/curriculo/install-preset");assert.equal(init?.method,"POST");assert.deepEqual(JSON.parse(String(init?.body)),input);
  return Response.json(result);
 }) as typeof fetch;
 assert.deepEqual(await installPedagogicalCourse(school,input,request),result);assert.equal(calls,1);
 for(const status of [401,403,409,503,200,400]){
  let attempts=0;
  await assert.rejects(installPedagogicalCourse(school,input,(async()=>{attempts++;return Response.json({ok:false,error:"Falha"},{status});}) as typeof fetch),e=>e instanceof PedagogicalCourseInstallError&&e.refreshRequired===(status!==400));
  assert.equal(attempts,1);
 }
 await assert.rejects(installPedagogicalCourse(school,input,(async()=>{throw new Error("network");}) as typeof fetch),{refreshRequired:true});
});
test("catalogue status includes the new draft after first page and keeps highest per class",async()=>{
 const rows:CurriculumStatusRow[]=Array.from({length:201},(_,i)=>({id:String(i).padStart(5,"0"),curso_id:i===200?"new-course":"old-course",classe_id:"class",status:"draft",version:i===200?1:i,ano_letivo_id:year}));
 const calls:(string|null)[]=[];
 const statuses=await readLatestCurriculumStatusPages(year,async(after,limit)=>{calls.push(after);return rows.filter(r=>after===null||r.id>after).slice(0,limit);});
 assert.deepEqual(calls,[null,"00199"]);assert.equal(statuses.length,2);assert.equal(statuses.find(r=>r.curso_id==="old-course")?.version,199);assert.equal(statuses.find(r=>r.curso_id==="new-course")?.version,1);
 await assert.rejects(readLatestCurriculumStatusPages(year,async()=>[{...rows[0],ano_letivo_id:school}]));
 await assert.rejects(readLatestCurriculumStatusPages(year,async()=>rows.slice(0,200)));
});
test("exact pedagogical branch uses the atomic writer before legacy flow; gates remain closed",()=>{
 const route=source("app/api/escola/[id]/admin/curriculo/install-preset/route.ts");
 const atomic=route.slice(route.indexOf("async function executePedagogicalInstall"),route.indexOf("export async function GET"));
 assert.match(atomic,/klasse_pedagogical_course_install_v1/);
 assert.doesNotMatch(atomic,/ensureCurriculumCourseOffering|curriculo_install_orchestrated|serviceRole|supabaseAdmin/);
 const post=route.slice(route.indexOf("export async function POST"));
 assert.ok(post.indexOf('authority?.membershipRole==="diretor_pedagogico"')<post.indexOf("authorizeCurriculumOperation("));
 assert.match(post,/canUsePedagogicalCourseInstallScope\(supabase,authority,resolvedEscolaId\)/);
 assert.doesNotMatch(post.slice(0,post.indexOf("const authz =")),/canUseCurriculumWriter\(/);
 assert.match(post,/body\?\.mode==="pedagogical_draft"/);
 const gate=source("lib/institutional-access/course-install-release.server.ts");
 assert.match(gate,/KLASSE_PEDAGOGICAL_COURSE_INSTALL_ENABLED==="true"/);
 assert.match(source("app/escola/[id]/direccao/page.tsx"),/canInstallCourses=\{courseInstallAllowed\} installationOnly=\{!canManage\}/);
 assert.match(source("components/escola/settings/CurriculumConfigurationWorkspace.tsx"),/academicOnly&&canInstallCourses&&escolaId&&anoLetivo\?\.id&&<OfficialCourseInstall/);
 assert.match(source("components/escola/settings/OfficialCourseInstall.tsx"),/<CourseCreateModal/);
 assert.match(source("components/escola/settings/OfficialCourseInstall.tsx"),/installPedagogicalCourse\(schoolId,payload\)/);
 assert.match(source("components/escola/settings/OfficialCourseInstall.tsx"),/lock.current\|\|refreshRequired/);
});

test("polo installation readiness is distinct from generic curricular authority",()=>{
 const gate=source("lib/institutional-access/course-install-release.server.ts");
 assert.match(gate,/klasse_pedagogical_course_install_allowed_v1/);
 assert.match(gate,/authority\?\.schoolId!==schoolId/);
 assert.match(gate,/!error&&data===true/);
 assert.doesNotMatch(gate,/curriculo_self_service_allowed_v1/);
 const page=source("app/escola/[id]/direccao/page.tsx");
 assert.match(page,/const canOpenCurriculum=canManage\|\|courseInstallAllowed/);
 assert.match(page,/pedagogicalNavigation\(authority,escolaId,authority.userId,canOpenCurriculum,availableAreas\)/);
 const workspace=source("components/escola/settings/CurriculumConfigurationWorkspace.tsx");
 assert.match(workspace,/if \(installationOnly \|\| !escolaId \|\| classDefinitionLock.current/);
 assert.match(workspace,/if \(installationOnly \|\| autoOpen.current/);
 assert.match(workspace,/!installationOnly && selectedCursoId && pendingPublishedClasses/);
 assert.match(workspace,/!installationOnly&&<div className="flex flex-wrap items-center gap-2">/);
 assert.match(workspace,/classDefinitionEditable=!installationOnly&&/);
 const status=source("app/api/escola/[id]/admin/curriculo/status/route.ts");
 assert.match(status,/installStatusRead=!authz.allowed&&authority\?\.membershipRole==="diretor_pedagogico"/);
 assert.match(status,/userEscolaId===escolaId&&await canUsePedagogicalCourseInstallScope/);
 assert.match(status,/if \(!authz.allowed&&!installStatusRead\)/);
});
