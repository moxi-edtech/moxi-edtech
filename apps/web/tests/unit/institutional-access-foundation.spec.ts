import {readFileSync} from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { institutionalPresets, recognizedCapabilities, type InstitutionalPreset } from "../../src/lib/institutional-access/catalog";
import { candidateRouteTemplates, composeInstitutionalNavigation } from "../../src/lib/institutional-access/navigation";
import { selectInstitutionalMetrics, projectInstitutionalMetrics } from "../../src/lib/institutional-access/dashboard";
import { sidebarConfig } from "../../src/lib/sidebarNav";
const hrefs=(role:InstitutionalPreset)=>{
 const p=institutionalPresets[role];
 const nav=composeInstitutionalNavigation(p.portal,p.requested,candidateRouteTemplates(p.requested));
 return nav.flatMap(i=>[i.href,...(i.children??[]).map(c=>c.href)]);
};
test("all eight proposed profiles have a dashboard and are not existing auth roles",()=>{
 assert.equal(Object.keys(institutionalPresets).length,8);
 for(const role of Object.keys(institutionalPresets) as InstitutionalPreset[]){
  const p=institutionalPresets[role];
  assert.ok(hrefs(role).length>0,role);
  assert.ok(selectInstitutionalMetrics(p.requested).length>0,role);
 }
 assert.deepEqual([...recognizedCapabilities(["super_admin","admin","diretor","__proto__",null])],[]);
});
test("no capabilities or no explicit route approvals: fail closed",()=>{
 const p=institutionalPresets.pedagogico;
 assert.deepEqual(composeInstitutionalNavigation(p.portal,p.requested,[]),[]);
 assert.deepEqual(composeInstitutionalNavigation(p.portal,[],candidateRouteTemplates(p.requested)),[]);
 assert.deepEqual(composeInstitutionalNavigation(p.portal,["super_admin"],candidateRouteTemplates(p.requested)),[]);
});
test("pedagogical and RH navigation cannot surface finance or administrative settings",()=>{
 for(const role of ["pedagogico","recursos_humanos"] as const){
  assert.ok(hrefs(role).every(h=>!/(financeiro|recebimentos|cobrancas|mensalidades|super-admin|acesso-alunos)/.test(h)),role);
 }
 assert.ok(hrefs("pedagogico").some(h=>h.endsWith("/provas")));
 assert.ok(hrefs("recursos_humanos").some(h=>h.endsWith("/ponto-professores")));
 assert.ok(!hrefs("recursos_humanos").some(h=>h.endsWith("/provas")));
});
test("assessor has aggregate-only cards, no individual finance or student route",()=>{
 assert.ok(hrefs("assessor").every(h=>!/(alunos|professores|financeiro|configuracoes)/.test(h)));
 assert.deepEqual(projectInstitutionalMetrics(institutionalPresets.assessor.requested,{receitas:123,docentes:55,comprovativos:9}),{receitas:123});
});
test("secretary auxiliary has no exception, issuance, cash or academic mutation shortcuts",()=>{
 const paths=hrefs("auxiliar_administrativo");
 assert.ok(paths.some(h=>h.endsWith("/balcao")));
 assert.ok(paths.every(h=>!/(reconciliacao|janelas|documentos-oficiais|fecho|recebimentos|operacoes-academicas)/.test(h)));
 assert.ok(hrefs("chefe_secretaria").some(h=>h.endsWith("/documentos-oficiais")));
});
test("group fallback uses only approved child; unmapped routes and badges are excluded",()=>{
 const before=JSON.stringify(sidebarConfig);
 const path="/escola/[escolaId]/operacoes/relatorios/mapa-aproveitamento";
 const nav=composeInstitutionalNavigation("operacoes",["reports.academic"],[path,"/escola/[escolaId]/operacoes/relatorios/propinas"]);
 assert.equal(nav.length,1);
 assert.equal(nav[0].href,path);
 assert.deepEqual(nav[0].children?.map(c=>c.href),[path]);
 assert.equal(nav[0].badge,undefined);
 assert.equal(JSON.stringify(sidebarConfig),before);
});
test("metric projection strips forbidden values, rejects NaN and preserves zero",()=>{
 const p=institutionalPresets.pedagogico;
 assert.deepEqual(projectInstitutionalMetrics(p.requested,{alunos:0,provas:3,receitas:900,propinas_atraso:1,notas:NaN}),{alunos:0,provas:3});
 assert.deepEqual(projectInstitutionalMetrics([], {alunos:100}),{});
});
test("approval, reverse, price and access grants are not inherent in any candidate preset",()=>{
 for(const p of Object.values(institutionalPresets)){
  const caps=recognizedCapabilities(p.requested);
  for(const c of ["exams.approve","payments.reverse","finance.pricing","access.manage"] as const)assert.ok(!caps.has(c),p.label);
 }
});

import { composeInstitutionalWorkspace } from "../../src/lib/institutional-access/workspace";
test("workspace projection rejects mismatched tenant, user, portal and absent snapshot",()=>{
 const scope={userId:"user-a",schoolId:"school-a",portal:"admin"} as const;
 const snapshot={...scope,capabilities:institutionalPresets.assessor.requested,approvedRouteTemplates:candidateRouteTemplates(institutionalPresets.assessor.requested)};
 const values={receitas:12,docentes:8};
 assert.deepEqual(composeInstitutionalWorkspace(scope,snapshot,values).values,{receitas:12});
 for(const mismatch of [null,{...snapshot,schoolId:"school-b"},{...snapshot,userId:"user-b"},{...snapshot,portal:"operacoes" as const}]){
  assert.deepEqual(composeInstitutionalWorkspace(scope,mismatch,values),{navigation:[],metricIds:[],values:{}});
 }
});

import { parseInstitutionalAuthority } from "../../src/lib/institutional-access/authority-contract";
test("canonical authority response must belong to exact identity and school",()=>{
 const value={user_id:"u",school_id:"s",membership_role:"secretaria",portal:"secretaria",capabilities:["dashboard.read","operations.summary"],approved_route_templates:[]};
 assert.deepEqual(parseInstitutionalAuthority(value,"u","s")?.capabilities,["dashboard.read","operations.summary"]);
 for(const bad of [null,{...value,user_id:"other"},{...value,school_id:"other"},{...value,membership_role:"pedagogico"},{...value,portal:"superadmin"},{...value,capabilities:["dashboard.read","super_admin"]},{...value,approved_route_templates:["/super-admin"]}]){
  assert.equal(parseInstitutionalAuthority(bad,"u","s"),null);
 }
});

test("both school directors request curriculum management without implicit financial mutations",()=>{
 for(const role of ["director_escola","pedagogico"] as const){
  const caps=recognizedCapabilities(institutionalPresets[role].requested);
  assert.ok(caps.has("curriculum.read"));
  assert.ok(caps.has("curriculum.manage"));
  assert.ok(!caps.has("finance.pricing"));
  assert.ok(!caps.has("payments.reverse"));
  assert.ok(!caps.has("access.manage"));
 }
});

test("institutional director snapshots are academic-only, bound to their exact portal and school",()=>{
 const capabilities=["dashboard.read","academic.summary","curriculum.read","curriculum.manage"];
 for(const [membership_role,portal] of [["diretor","admin"],["diretor_pedagogico","operacoes"]]){
  const value={user_id:"u",school_id:"s",membership_role,portal,capabilities,approved_route_templates:[]};
  assert.deepEqual(parseInstitutionalAuthority(value,"u","s")?.capabilities,capabilities);
  assert.equal(parseInstitutionalAuthority(value,"u","s")?.portal,"admin");
  for(const bad of [{...value,portal:"financeiro"},{...value,capabilities:[...capabilities,"finance.read"]},{...value,capabilities:[...capabilities,"access.manage"]},{...value,capabilities:capabilities.slice(0,3)},{...value,approved_route_templates:["/super-admin"]}]){
   assert.equal(parseInstitutionalAuthority(bad,"u","s"),null);
  }
  assert.equal(parseInstitutionalAuthority(value,"u","other"),null);
 }
});

import { normalizePapel, mapPapelToGlobalRole, hasPermission, roleMatchesAllowedRoles, getDefaultK12PortalPathForRole } from "../../src/lib/permissions";
import { directorNavigation, isDirectorSchoolPath, directorRouteAlias, rewriteDirectorQuery, canAccessDirectorArea } from "../../src/lib/institutional-access/director-routes";
test("director identities do not inherit the legacy administration permission map",()=>{
 for(const role of ["diretor","diretor_pedagogico"]){
  assert.equal(normalizePapel(role),role);
  assert.equal(mapPapelToGlobalRole(role),role);
  assert.equal(hasPermission(role,"criar_usuario"),false);
  assert.equal(hasPermission(role,"visualizar_financeiro"),false);
  assert.equal(roleMatchesAllowedRoles(role,["admin","admin_escola","financeiro"]),false);
  assert.equal(getDefaultK12PortalPathForRole(role,"zinga"),role==="diretor_pedagogico"?"/escola/zinga/admin/dashboard":"/escola/zinga/direccao");
 }
});
test("director navigation is exact, scoped, and does not use generic admin items",()=>{
 const authority=parseInstitutionalAuthority({user_id:"u",school_id:"s",membership_role:"diretor",portal:"admin",capabilities:["dashboard.read","academic.summary","curriculum.read","curriculum.manage"],approved_route_templates:[]},"u","s");
 assert.ok(authority);
 assert.deepEqual(directorNavigation(authority,"s","u").map(item=>item.href),["/escola/s/direccao"]);
 assert.deepEqual(directorNavigation(authority,"other","u"),[]);
 assert.deepEqual(directorNavigation(authority,"s","other"),[]);
 assert.deepEqual(directorNavigation(null,"s","u"),[]);
 assert.equal(isDirectorSchoolPath("/direccao"),true);
 for(const path of ["/admin/dashboard","/operacoes/financeiro","/financeiro","/direccao-extra","/direccao/unknown"]) assert.equal(isDirectorSchoolPath(path),false);
});

test("both exact director landings alias the guarded workspace",()=>{
 assert.equal(isDirectorSchoolPath("/admin/dashboard","diretor_pedagogico"),true);
 for(const path of ["/admin/dashboard/extra","/admin/notas/extra","/admin/configuracoes/financeiro","/operacoes/dashboard","/financeiro"])assert.equal(isDirectorSchoolPath(path,"diretor_pedagogico"),false,path);
 assert.equal(isDirectorSchoolPath("/admin/dashboard","diretor"),true);
});

test("pedagogical exam capabilities are explicit and cannot introduce finance or credential authority",()=>{
 const base={user_id:"u",school_id:"s",membership_role:"diretor_pedagogico",portal:"operacoes",approved_route_templates:[],capabilities:["dashboard.read","academic.summary","curriculum.read","curriculum.manage","exams.read","exams.review","exams.approve"]};
 assert.ok(parseInstitutionalAuthority(base,"u","s"));
 for(const extra of ["finance.read","access.manage","staff.manage","payments.receive"])assert.equal(parseInstitutionalAuthority({...base,capabilities:[...base.capabilities,extra]},"u","s"),null);
 assert.equal(parseInstitutionalAuthority({...base,capabilities:base.capabilities.slice(0,6)},"u","s"),null);
 assert.equal(parseInstitutionalAuthority({...base,membership_role:"diretor",portal:"admin"},"u","s"),null);
});

test("exam authority requires explicit authoring and distribution capabilities and preserves review-only guards",()=>{
 const root="src/";
 const source=(file:string)=>readFileSync(root+file,"utf8");
 const a=source("lib/provas/access.ts");
 assert.match(a,/readInstitutionalAuthority\(db,escolaId\)/);
 assert.match(a,/author=authority.capabilities.includes\("exams.author"\)/);
 assert.match(a,/distribute=authority.capabilities.includes\("exams.distribute"\)/);
 assert.match(a,/admin:true,author,distribute,reviewOnly:!author/);
 assert.match(source("app/api/escola/[id]/provas/route.ts"),/access\.reviewOnly&&!\["aprovar","devolver","publicar_revisao","devolver_revisao"\]\.includes\(data\.acao\)/);
 assert.match(source("app/api/escola/[id]/provas/agendamento/route.ts"),/access.reviewOnly/);
 assert.match(source("app/api/escola/[id]/provas/print/route.ts"),/access.reviewOnly&&mode!=="conferencia"/);
 assert.match(source("app/escola/[id]/direccao/page.tsx"),/showExams&&!canReview/);
});

test("grade supervision and reopening are separate gated capabilities and exact paths",()=>{
 const base={user_id:"u",school_id:"s",membership_role:"diretor_pedagogico",portal:"operacoes",approved_route_templates:[],capabilities:["dashboard.read","academic.summary","curriculum.read","curriculum.manage"]};
 assert.ok(parseInstitutionalAuthority({...base,capabilities:[...base.capabilities,"grades.read"]},"u","s"));
 assert.ok(parseInstitutionalAuthority({...base,capabilities:[...base.capabilities,"grades.read","grades.reopen"]},"u","s"));
 assert.equal(parseInstitutionalAuthority({...base,capabilities:[...base.capabilities,"grades.reopen"]},"u","s"),null);
 assert.equal(isDirectorSchoolPath("/admin/notas","diretor_pedagogico"),true);
 assert.equal(isDirectorSchoolPath("/admin/notas","diretor"),false);
 assert.equal(isDirectorSchoolPath("/admin/notas/extra","diretor_pedagogico"),false);
});

test("teacher assignment capabilities are one exact group, without staff, schedule or finance grants",()=>{
 const base={user_id:"u",school_id:"s",membership_role:"diretor_pedagogico",portal:"operacoes",approved_route_templates:[],capabilities:["dashboard.read","academic.summary","curriculum.read","curriculum.manage"]};
 const group=["classes.read","teachers.read","teachers.assign"];
 assert.ok(parseInstitutionalAuthority({...base,capabilities:[...base.capabilities,...group]},"u","s"));
 assert.equal(parseInstitutionalAuthority({...base,capabilities:[...base.capabilities,"teachers.assign"]},"u","s"),null);
 for(const extra of ["staff.manage","access.manage","schedules.manage","finance.read"])assert.equal(parseInstitutionalAuthority({...base,capabilities:[...base.capabilities,...group,extra]},"u","s"),null);
});

test("timetable publication is a narrow capability bound to the assignment group",()=>{
 const base={user_id:"u",school_id:"s",membership_role:"diretor_pedagogico",portal:"operacoes",approved_route_templates:[],capabilities:["dashboard.read","academic.summary","curriculum.read","curriculum.manage"]};
 const assign=["classes.read","teachers.read","teachers.assign"];
 const schedules=["schedules.read","schedules.publish_initial"];
 assert.ok(parseInstitutionalAuthority({...base,capabilities:[...base.capabilities,...assign,...schedules]},"u","s"));
 for(const extras of [schedules,[...assign,"schedules.read"],[...assign,"schedules.publish_initial"],[...assign,...schedules,"schedules.manage"],[...assign,...schedules,"staff.manage"]]){
  assert.equal(parseInstitutionalAuthority({...base,capabilities:[...base.capabilities,...extras]},"u","s"),null);
 }
});

test("assignment changes require both exact capabilities and the existing assignment group",()=>{
 const base={user_id:"u",school_id:"s",membership_role:"diretor_pedagogico",portal:"operacoes",approved_route_templates:[],capabilities:["dashboard.read","academic.summary","curriculum.read","curriculum.manage"]};
 const assignment=["classes.read","teachers.read","teachers.assign"];
 const changes=["teachers.replace","teachers.remove"];
 assert.ok(parseInstitutionalAuthority({...base,capabilities:[...base.capabilities,...assignment,...changes]},"u","s"));
 for(const extras of [changes,[...assignment,"teachers.replace"],[...assignment,"teachers.remove"],[...assignment,...changes,"staff.manage"],[...assignment,...changes,"finance.read"]])assert.equal(parseInstitutionalAuthority({...base,capabilities:[...base.capabilities,...extras]},"u","s"),null);
});

test("official teacher synchronization and editor require every exact academic capability",()=>{
 const base={user_id:"u",school_id:"s",membership_role:"diretor_pedagogico",portal:"operacoes",approved_route_templates:[],capabilities:["dashboard.read","academic.summary","curriculum.read","curriculum.manage"]};
 const prerequisites=["classes.read","teachers.read","teachers.assign","teachers.replace","teachers.remove","schedules.read","schedules.publish_initial"];
 const enabled=[...base.capabilities,...prerequisites,"schedules.sync_assignments"];
 assert.ok(parseInstitutionalAuthority({...base,capabilities:enabled},"u","s"));
 for(const missing of prerequisites)assert.equal(parseInstitutionalAuthority({...base,capabilities:enabled.filter(c=>c!==missing)},"u","s"),null);
 assert.ok(parseInstitutionalAuthority({...base,capabilities:[...enabled,"schedules.manage"]},"u","s"));
 for(const missing of [...prerequisites,"schedules.sync_assignments"])assert.equal(parseInstitutionalAuthority({...base,capabilities:[...enabled,"schedules.manage"].filter(c=>c!==missing)},"u","s"),null);
 for(const forbidden of ["staff.manage","access.manage","finance.read"])assert.equal(parseInstitutionalAuthority({...base,capabilities:[...enabled,"schedules.manage",forbidden]},"u","s"),null);
});

test("class creation and editing are delegated as exact academic capabilities",()=>{
 const base={user_id:"u",school_id:"s",membership_role:"diretor_pedagogico",portal:"operacoes",approved_route_templates:[],capabilities:["dashboard.read","academic.summary","curriculum.read","curriculum.manage"]};
 const assignments=["classes.read","teachers.read","teachers.assign"];
 const enabled=[...base.capabilities,...assignments,"classes.create","classes.edit"];
 assert.ok(parseInstitutionalAuthority({...base,capabilities:enabled},"u","s"));
 for(const missing of [...assignments,"classes.create","classes.edit"])assert.equal(parseInstitutionalAuthority({...base,capabilities:enabled.filter(c=>c!==missing)},"u","s"),null);
 for(const forbidden of ["staff.manage","finance.read","access.manage"])assert.equal(parseInstitutionalAuthority({...base,capabilities:[...enabled,forbidden]},"u","s"),null);
});

test("pedagogical compatibility aliases only use already authorized workspaces",()=>{
 const pairs = [
  ["/admin/alunos","alunos"],["/operacoes/alunos","alunos"],["/admin/dashboard","dashboard"],["/admin/notas","notas"],["/operacoes/notas","notas"],
  ["/admin/provas","provas"],["/operacoes/provas","provas"],["/admin/turmas","turmas"],
  ["/operacoes/turmas","turmas"],["/admin/professores","professores"],["/operacoes/professores","professores"],
  ["/professores","professores"],["/horarios/quadro","horarios"],["/operacoes/horarios/quadro","horarios"],
  ["/operacoes/turmas/preparar","preparar-turmas"],["/admin/turmas/preparar","preparar-turmas"],
  ["/admin/configuracoes/turmas","curriculo"],["/operacoes/configuracoes/turmas","curriculo"],
 ] as const;
 for(const [path,area] of pairs){
  assert.equal(directorRouteAlias(path,"diretor_pedagogico"),area);
  assert.equal(directorRouteAlias(path+"/","diretor_pedagogico"),area);
  assert.equal(directorRouteAlias(path,"diretor"),["dashboard","curriculo","turmas","horarios"].includes(area)?area:null);
  assert.equal(directorRouteAlias(path,"admin_financeiro"),null);
  assert.equal(directorRouteAlias(path+"/extra","diretor_pedagogico"),null);
  const query=new URLSearchParams("area=financeiro&area=provas&turma=t");
  rewriteDirectorQuery(query,area);
  if(area!=="dashboard")assert.deepEqual(query.getAll("area"),[area]);
  assert.equal(query.get("turma"),"t");
 }
 for(const path of ["/admin/financeiro","/admin/funcionarios","/operacoes/admissoes","/operacoes/recebimentos","/secretaria","/financeiro","/admin/configuracoes/financeiro","/admin/turmas/evil","/admin/relatorios","/admin/notas/print"]) assert.equal(isDirectorSchoolPath(path,"diretor_pedagogico"),false,path);
 const base={user_id:"u",school_id:"s",membership_role:"diretor_pedagogico",portal:"operacoes",approved_route_templates:[],capabilities:["dashboard.read","academic.summary","curriculum.read","curriculum.manage"]};
 const minimal=parseInstitutionalAuthority(base,"u","s");
 assert.equal(canAccessDirectorArea(minimal,undefined),true);
 assert.equal(canAccessDirectorArea(minimal,"curriculo"),true);
 for(const area of ["notas","provas","docencia","turmas","professores","horarios","reaberturas","alunos","documentos","relatorios","avaliacao","calendario","planos","frequencia","fechos","financeiro","__proto__","constructor",["notas"],null,"dashboard"]) {
  // Explicit dashboard is permitted by the registry, not by an arbitrary role.
  if(area==="dashboard")assert.equal(canAccessDirectorArea(minimal,area),true);
  else assert.equal(canAccessDirectorArea(minimal,area),false);
 }
 const full=parseInstitutionalAuthority({...base,capabilities:[...base.capabilities,"grades.read","grades.reopen","exams.read","exams.review","exams.approve","classes.read","teachers.read","teachers.assign","schedules.read","schedules.publish_initial"]},"u","s");
 for(const area of ["notas","provas","docencia","turmas","professores","horarios","reaberturas"])assert.equal(canAccessDirectorArea(full,area),true);
 assert.equal(canAccessDirectorArea(null,"notas"),false);
});

test("general and pedagogical directors share exact gated classes and timetable pages, never finance or foreign authority",()=>{
 const base={user_id:"u",school_id:"s",approved_route_templates:[],capabilities:["dashboard.read","academic.summary","curriculum.read","curriculum.manage"]};
 const required=["classes.read","teachers.read","teachers.assign","classes.create","classes.edit","teachers.replace","teachers.remove","schedules.read","schedules.publish_initial","schedules.sync_assignments","schedules.manage"];
 for(const role of ["diretor","diretor_pedagogico"]){
  const wire={...base,membership_role:role,portal:role==="diretor"?"admin":"operacoes"};
  const authority=parseInstitutionalAuthority({...wire,capabilities:[...base.capabilities,...required]},"u","s");
  assert.ok(authority);
  for(const [path,area] of [["/operacoes/turmas","turmas"],["/operacoes/horarios/quadro","horarios"]]){
   assert.equal(directorRouteAlias(path,role),area);
   assert.equal(canAccessDirectorArea(authority,area),true);
   assert.equal(canAccessDirectorArea(parseInstitutionalAuthority(wire,"u","s"),area),false);
   assert.equal(canAccessDirectorArea(parseInstitutionalAuthority({...wire,capabilities:[...base.capabilities,...required]},"u","foreign"),area),false);
   assert.equal(canAccessDirectorArea({...authority,membershipRole:"professor"},area),false);
   assert.equal(canAccessDirectorArea({...authority,membershipRole:"aluno"},area),false);
  }
  for(const path of ["/operacoes/financeiro","/financeiro","/operacoes/turmas/evil","/admin/configuracoes/financeiro"])assert.equal(directorRouteAlias(path,role),null);
  assert.equal(parseInstitutionalAuthority({...wire,capabilities:[...base.capabilities,...required,"finance.read"]},"u","s"),null);
 }
 for(const role of ["professor","aluno"])for(const path of ["/admin/dashboard","/operacoes/turmas","/operacoes/horarios/quadro"])assert.equal(directorRouteAlias(path,role),null);
 const general=parseInstitutionalAuthority({...base,membership_role:"diretor",portal:"admin",capabilities:[...base.capabilities,...required]},"u","s");
 assert.ok(general);
 assert.equal(canAccessDirectorArea(general,"provas"),false);
 assert.equal(canAccessDirectorArea(general,"avaliacao"),false);
 assert.deepEqual(directorNavigation(general,"foreign","u"),[]);
 assert.deepEqual(directorNavigation(general,"s","u").map(i=>i.href),["/escola/s/direccao","/escola/s/operacoes/turmas","/escola/s/operacoes/horarios/quadro"]);
});
