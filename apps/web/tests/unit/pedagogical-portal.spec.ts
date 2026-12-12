import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sidebarConfig } from "../../src/lib/sidebarNav";
import { resolvePortalNavigationRole,preservesPedagogicalContext } from "../../src/lib/directionNavigation";
const src=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
test("Pedagógico removes administrative domains and keeps existing academic modules",()=>{
 const items=sidebarConfig.admin!.flatMap(item=>[item,...(item.children??[])]);
 for(const item of items)assert.doesNotMatch(item.href,/financeiro|fecho-diario|admissoes|rematricula|funcionarios|comunicacao|assinatura|\/ai\//);
 for(const label of ["Currículos","Central de provas","Gestão de notas","Mapa de aproveitamento"])assert.ok(items.some(i=>i.label===label),label);
});
test("pedagogical dashboard reads only academic projection before operations query branch",()=>{
 const data=src("components/layout/escola-admin/EscolaAdminDashboardData.tsx");
 const projection=data.slice(data.indexOf('if (mode === "admin")'),data.indexOf("let missingPricingQuery"));
 assert.match(projection,/requireRoleInSchool/);
 assert.match(projection,/klasse_auth_session_live/);
 assert.match(projection,/vw_admin_dashboard_counts/);
 assert.doesNotMatch(projection,/readDashboardCore|vw_financeiro|mensalidades|readPagamentosRecentes|readInadimplenciaTop/);
 const kpis=src("components/layout/escola-admin/KpiSection.tsx");
 assert.match(kpis,/label: "Registos de notas"/);
 assert.doesNotMatch(kpis,/label: "Financeiro"|trend: \{ value: (12|2|5),/);
});
test("pedagogical context stays in shared academic modules, never other actors, tenants or finance",()=>{
 const scope={userId:"a",schoolParam:"s",portal:"admin" as const};
 for(const path of ["/admin/dashboard","/admin/provas","/horarios/quadro","/professores","/operacoes/academico","/operacoes/alunos","/operacoes/turmas","/operacoes/configuracoes/turmas"])assert.equal(resolvePortalNavigationRole("/escola/s"+path,null,scope,"a"),"admin");
 for(const path of ["/financeiro","/admin/configuracoes/financeiro","/operacoes/financeiro","/secretaria/admissoes"])assert.equal(preservesPedagogicalContext("/escola/s"+path,scope,"a"),false);
 assert.equal(preservesPedagogicalContext("/escola/other/admin/dashboard",scope,"a"),false);
 assert.equal(preservesPedagogicalContext("/escola/s/admin/dashboard",scope,"other"),false);
 assert.equal(resolvePortalNavigationRole("/escola/s/admin/provas","admin",{userId:"a",schoolParam:"s"},"a"),"operacoes");
});

test("the pedagogical dashboard is no longer swallowed by a global operations redirect",()=>{
 const config=readFileSync(new URL("../../next.config.ts",import.meta.url),"utf8");
 assert.doesNotMatch(config,/source: "\/escola\/:id\/admin\/dashboard",\s*destination: "\/escola\/:id\/operacoes\/dashboard"/);
 assert.match(src("middleware.ts"),/fresh.role==="diretor_pedagogico"[\s\S]*?target.pathname=/);
 assert.match(src("app/escola/[id]/(portal)/admin/relatorios/mapa-aproveitamento/page.tsx"),/escolaId=\{escolaId\}/);
});

test("exact pedagogical director uses the shared dashboard presentation and scoped metrics",()=>{
 const route=src("app/escola/[id]/direccao/page.tsx");
 const data=src("components/institutional-access/DirectorAcademicDashboard.tsx");
 const presentation=src("components/layout/escola-admin/PedagogicalDashboardPresentation.tsx");
 assert.match(route,/exactPedagogical&&\(query.area===undefined/);
 assert.match(route,/<DirectorAcademicDashboard/);
 assert.match(route,/<AppShell[^>]*directorPresentation=\{\{items:orderedItems,activeHref,title,schoolId:escolaId,userId:authority.userId/);
 assert.doesNotMatch(route,/<Sidebar|<SignOutButton|<header/);
 const shell=src("components/layout/klasse/AppShell.tsx");
 assert.match(shell,/if \(directorPresentation\) return directorPresentation.items/);
 assert.match(shell,/<Topbar/);
 assert.match(shell,/activeHref=\{directorPresentation\?\.activeHref\}/);
 assert.match(shell,/onOpenNavigation=\{directorPresentation/);
 assert.match(shell,/directorPresentation \? null : pathname/);
 assert.match(data,/rpc\("pedagogical_dashboard_v1"/);
 assert.match(data,/<PedagogicalDashboardPresentation/);
 assert.doesNotMatch(data,/vw_admin_dashboard_counts|klasse_dashboard_core_v1|financeiro|mensalidades/);
 assert.match(presentation,/<PortalCulturalSignature/);
 assert.match(presentation,/<EstadoVitalBanner/);
 assert.match(src("components/layout/escola-admin/EscolaAdminDashboardData.tsx"),/<PedagogicalDashboardPresentation/);
});

test("pedagogical approval summary and queue use live capabilities, never legacy role grants",()=>{
 for(const path of ["app/api/portal-actions/academic/route.ts","app/api/portal-actions/queue/route.ts"]){
  const route=src(path);
  assert.match(route,/readPedagogicalApprovalAuthority\([^,]+, escolaId, actor\)/);
  assert.match(route,/!exactPedagogical && Boolean\(academic/);
  assert.match(route,/!exactPedagogical && /);
 }
 const authority=src("lib/institutional-access/authority.server.ts");
 assert.match(authority,/authority.userId === actor && authority.schoolId === schoolId/);
 assert.match(authority,/capabilities.includes\("grades.reopen"\)/);
 assert.match(authority,/capabilities.includes\("exams.review"\).*capabilities.includes\("exams.approve"\)/);
 const shell=src("components/layout/klasse/AppShell.tsx");
 assert.match(shell,/directorPresentation && kind !== "reabertura" && kind !== "provas"/);
 assert.match(shell,/navRole !== "admin" && !directorPresentation/);
 assert.match(src("components/layout/klasse/Topbar.tsx"),/onOpenNavigation && <button/);
});

test("pedagogical class and teacher entries reuse one workspace and the existing authority",()=>{
 const route=src("app/escola/[id]/direccao/page.tsx");
 const workspace=src("components/institutional-access/DirectorTeacherAssignmentWorkspace.tsx");
 const dashboard=src("components/institutional-access/DirectorAcademicDashboard.tsx");
 assert.match(route,/const showClasses=query.area==="turmas"/);
 assert.match(route,/const showTeachers=query.area==="professores"/);
 assert.match(route,/const showAssignments=query.area==="docencia"\|\|showClasses\|\|showTeachers\|\|showTimetables/);
 assert.match(route,/if\(showAssignments&&!canAssign\)notFound\(\)/);
 assert.match(route,/if\(canAssign\)\{\s*items.push\(\{href:.*\?area=turmas.*label:"Turmas"/);
 assert.match(route,/items.push\(\{href:.*\?area=professores.*label:"Professores"/);
 assert.match(route,/const canManageClasses=\(showClasses\|\|query.area==="docencia"\)&&canAssign&&authority.capabilities.includes\("classes.create"\)&&authority.capabilities.includes\("classes.edit"\)/);
 assert.match(workspace,/\(area==="docencia"\|\|area==="turmas"\)&&classManagement&&<DirectorClassManagement/);
 assert.match(workspace,/\(area==="docencia"\|\|area==="professores"\)&&turma&&<TeacherAssignmentProposals/);
 assert.match(workspace,/area==="horarios"&&turma&&canEditTimetable&&<DirectorTimetableEditor/);
 assert.match(dashboard,/if\(canAssign\)\{\s*links.push\(\{label:"Turmas"/);
 assert.match(dashboard,/links.push\(\{label:"Professores"/);
 assert.match(src("components/layout/escola-admin/PedagogicalDashboardPresentation.tsx"),/<DashboardHeader title="Visão académica"/);
});
