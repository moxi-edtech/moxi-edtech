import { test } from "node:test";
import assert from "node:assert/strict";
import { canAccessDirectorArea, directorRouteAlias, pedagogicalActiveHref, pedagogicalNavigation } from "../../src/lib/institutional-access/director-routes";
import type { InstitutionalAuthority } from "../../src/lib/institutional-access/authority-contract";
const authority:InstitutionalAuthority={
 userId:"actor",schoolId:"school",membershipRole:"diretor_pedagogico",portal:"admin",approvedRouteTemplates:[],
 capabilities:["dashboard.read","academic.summary","calendar.read","calendar.manage"],
};
const links=(a=authority,ready=false)=>pedagogicalNavigation(a,"school","actor",false,
 ready?new Set(["configuracao-calendario"]):new Set()).flatMap(item=>[item,...(item.children??[])]);
test("calendar settings require writer readiness as well as the two academic capabilities",()=>{
 assert.equal(canAccessDirectorArea(authority,"configuracao-calendario"),true);
 assert.ok(!links().some(item=>item.href.endsWith("/configuracoes/calendario")));
 assert.ok(links(authority,true).some(item=>item.href==="/escola/school/operacoes/configuracoes/calendario"));
 for(const missing of ["calendar.read","calendar.manage"]){
  const without={...authority,capabilities:authority.capabilities.filter(cap=>cap!==missing)};
  assert.equal(canAccessDirectorArea(without,"configuracao-calendario"),false);
  assert.ok(!links(without,true).some(item=>item.href.endsWith("/configuracoes/calendario")));
 }
});
test("calendar settings preserve actor and school boundaries in the shared sidebar",()=>{
 assert.deepEqual(pedagogicalNavigation(authority,"another-school","actor",false,new Set(["configuracao-calendario"])),[]);
 assert.deepEqual(pedagogicalNavigation(authority,"school","another-actor",false,new Set(["configuracao-calendario"])),[]);
 assert.ok(!links({...authority,membershipRole:"financeiro"},true).length);
 assert.ok(!links(authority,true).some(item=>/financeiro|pagamentos|assinatura|seguranca/.test(item.href)));
});
test("the calendar alias authorizes only its exact academic destination",()=>{
 assert.equal(directorRouteAlias("/operacoes/configuracoes/calendario","diretor_pedagogico"),"configuracao-calendario");
 assert.equal(directorRouteAlias("/admin/configuracoes/calendario","diretor_pedagogico"),"configuracao-calendario");
 assert.equal(pedagogicalActiveHref("school","configuracao-calendario"),"/escola/school/operacoes/configuracoes/calendario");
 for(const suffix of ["/operacoes/configuracoes/calendario/financeiro","/operacoes/configuracoes/financeiro","/admin/configuracoes/avancado"]){
  assert.equal(directorRouteAlias(suffix,"diretor_pedagogico"),null);
 }
 assert.equal(directorRouteAlias("/operacoes/configuracoes/calendario","diretor"),null);
});
