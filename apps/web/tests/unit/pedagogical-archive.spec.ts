import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {canAccessDirectorArea,directorRouteAlias,pedagogicalNavigation} from "../../src/lib/institutional-access/director-routes";
import type {InstitutionalAuthority} from "../../src/lib/institutional-access/authority-contract";
const authority:InstitutionalAuthority={userId:"actor",schoolId:"school",membershipRole:"diretor_pedagogico",portal:"admin",approvedRouteTemplates:[],capabilities:["dashboard.read","academic.summary","classes.read","documents.academic.read","attendance.read","schedules.read","curriculum.read","reports.academic"]};
const src=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
test("historical archive uses exact alias, capability and backend readiness",()=>{
 assert.equal(directorRouteAlias("/operacoes/academico/arquivo","diretor_pedagogico"),"arquivo");
 assert.equal(directorRouteAlias("/operacoes/academico/arquivo/financeiro","diretor_pedagogico"),null);
 const links=(a:InstitutionalAuthority,ready:boolean)=>pedagogicalNavigation(a,"school","actor",false,ready?new Set(["arquivo"]):new Set()).flatMap(item=>[item,...(item.children??[])]);
 assert.equal(canAccessDirectorArea(authority,"arquivo"),true);
 assert.ok(!links(authority,false).some(item=>item.href.endsWith("/arquivo")));
 assert.ok(links(authority,true).some(item=>item.href.endsWith("/arquivo")));
 for(const cap of ["classes.read","documents.academic.read","attendance.read","schedules.read","curriculum.read","reports.academic"]){
  const denied={...authority,capabilities:authority.capabilities.filter(c=>c!==cap)};
  assert.equal(canAccessDirectorArea(denied,"arquivo"),false);
  assert.ok(!links(denied,true).some(item=>item.href.endsWith("/arquivo")));
 }
});
test("pedagogical archive PDF uses authenticated download and no signed URL",()=>{
 const route=src("app/api/secretaria/operacoes-academicas/arquivo/pauta/[id]/route.ts");
 const branch=route.slice(route.indexOf("if(permission.pedagogical)"),route.indexOf("const [turmaRes, pautaRes]"));
 assert.match(branch,/klasse_pedagogical_archive_pauta_v1/);
 assert.match(branch,/\.download\(data.path\)/);
 assert.match(branch,/private, no-store/);
 assert.doesNotMatch(branch,/createSignedUrl|service[_]role|supabaseAdmin/);
});
test("archive academic mode exposes only homologation-bound records, not finance or nominal exports",()=>{
 const hub=src("components/academico/AcademicArchiveHub.tsx");
 assert.match(hub,/if \(academicOnly\) return \[\{ title: "Turmas e classes"/);
 assert.match(hub,/academicOnly=\{academicOnly\}/);
 const turma=src("components/academico/HistoricalTurmasPanel.tsx");
 assert.match(turma,/\{!academicOnly && <>[\s\S]*Lista PDF[\s\S]*Lista Excel[\s\S]*Ver turma[\s\S]*<\/>\}/);
 const analytics=src("components/academico/ArchiveAnalyticsPanel.tsx");
 assert.match(analytics,/if \(academicOnly \|\| !showFinance\) return/);
 assert.match(analytics,/\{!academicOnly&&<div/);
});
