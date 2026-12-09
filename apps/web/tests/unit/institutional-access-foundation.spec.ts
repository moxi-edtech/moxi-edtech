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
 assert.deepEqual([...recognizedCapabilities(["super_admin","admin","diretor_geral","__proto__",null])],[]);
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
 for(const [membership_role,portal] of [["diretor_geral","operacoes"],["diretor_pedagogico","admin"]]){
  const capabilities=["dashboard.read","academic.summary","staff.summary"];
  const value={user_id:"u",school_id:"s",membership_role,portal,capabilities,approved_route_templates:[]};
  assert.deepEqual(parseInstitutionalAuthority(value,"u","s")?.capabilities,capabilities);
  for(const bad of [{...value,portal:"financeiro"},{...value,capabilities:[...capabilities,"finance.read"]},{...value,capabilities:[...capabilities,"access.manage"]},{...value,capabilities:capabilities.slice(0,-1)},{...value,approved_route_templates:["/super-admin"]}]){
   assert.equal(parseInstitutionalAuthority(bad,"u","s"),null);
  }
  assert.equal(parseInstitutionalAuthority(value,"u","other"),null);
 }
});

import { normalizePapel, mapPapelToGlobalRole, hasPermission, roleMatchesAllowedRoles, getDefaultK12PortalPathForRole } from "../../src/lib/permissions";
import { directorNavigation, isDirectorSchoolPath } from "../../src/lib/institutional-access/director-routes";
test("director identities do not inherit the legacy administration permission map",()=>{
 for(const role of ["diretor_geral","diretor_pedagogico"]){
  assert.equal(normalizePapel(role),role);
  assert.equal(mapPapelToGlobalRole(role),role);
  assert.equal(hasPermission(role,"criar_usuario"),false);
  assert.equal(hasPermission(role,"visualizar_financeiro"),false);
  assert.equal(roleMatchesAllowedRoles(role,["admin","admin_escola","financeiro"]),false);
  assert.equal(getDefaultK12PortalPathForRole(role,"zinga"),role==="diretor_geral"?"/escola/zinga/operacoes/dashboard":"/escola/zinga/admin/dashboard");
 }
});
test("director navigation is exact, scoped, and does not use generic admin items",()=>{
 const authority=parseInstitutionalAuthority({user_id:"u",school_id:"s",membership_role:"diretor_geral",portal:"operacoes",capabilities:["dashboard.read","academic.summary","staff.summary"],approved_route_templates:[]},"u","s");
 assert.ok(authority);
 assert.deepEqual(directorNavigation(authority,"s","u").map(item=>item.href),["/escola/s/operacoes/dashboard"]);
 assert.deepEqual(directorNavigation(authority,"other","u"),[]);
 assert.deepEqual(directorNavigation(authority,"s","other"),[]);
 assert.deepEqual(directorNavigation(null,"s","u"),[]);
 assert.equal(isDirectorSchoolPath("diretor_geral","/direccao"),true);
 for(const path of ["/admin/dashboard","/operacoes/financeiro","/financeiro","/direccao-extra","/direccao/unknown"]) assert.equal(isDirectorSchoolPath("diretor_geral",path),false);
});

test("directors have only their own exact dashboard; no opposite portal or nested path",()=>{
 assert.equal(isDirectorSchoolPath("diretor_geral","/operacoes/dashboard"),true);
 assert.equal(isDirectorSchoolPath("diretor_pedagogico","/admin/dashboard"),true);
 assert.equal(isDirectorSchoolPath("diretor_pedagogico","/operacoes/dashboard"),false);
 assert.equal(isDirectorSchoolPath("diretor_geral","/operacoes/dashboard/other"),false);
});
