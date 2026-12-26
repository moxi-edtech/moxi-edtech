import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pedagogicalNavigation, pedagogicalActiveHref, directorRouteAlias, canAccessDirectorArea, pedagogicalSettingsLinks } from "../../src/lib/institutional-access/director-routes";
import type { InstitutionalAuthority } from "../../src/lib/institutional-access/authority-contract";
import { sidebarConfig } from "../../src/lib/sidebarNav";
import { resolvePortalNavigationRole,preservesPedagogicalContext } from "../../src/lib/directionNavigation";
const src=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
test("Pedagógico removes administrative domains and keeps existing academic modules",()=>{
 const items=sidebarConfig.admin!.flatMap(item=>[item,...(item.children??[])]);
 for(const item of items)assert.doesNotMatch(item.href,/financeiro|fecho-diario|admissoes|rematricula|funcionarios|comunicacao|assinatura|\/ai\//);
 for(const label of ["Currículos","Central de provas","Gestão de notas","Mapa de aproveitamento","Documentos","Pautas"])assert.ok(items.some(i=>i.label===label),label);
});
test("pedagogical dashboard reads only academic projection before operations query branch",()=>{
 const data=src("components/layout/escola-admin/EscolaAdminDashboardData.tsx");
 const projection=data.slice(data.indexOf('if (mode === "admin")'),data.indexOf("const missingPricingQuery"));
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
 assert.match(src("middleware.ts"),/isDirectorRole\(fresh.role\) && directorArea !== null[\s\S]*?target.pathname=/);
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
 assert.match(shell,/directorPresentation.approvalKinds/);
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
 assert.match(route,/if\(showAssignments&&!showClasses&&!canAssign\)notFound\(\)/);
 assert.match(route,/const \[allowed,courseInstallAllowed,calendarSettingsAllowed,flowsAllowed,archiveAllowed,school,contract\]=await Promise\.all\(\[[\s\S]*?canUsePedagogicalCourseInstallScope\(db,authority,escolaId\)/);
 assert.match(route,/const canOpenCurriculum=canManage\|\|courseInstallAllowed/);
 assert.match(route,/pedagogicalNavigation\(authority,escolaId,authority.userId,canOpenCurriculum,availableAreas\)/);
 assert.match(route,/const canManageClasses=\(showClasses\|\|query.area==="docencia"\)&&canAssign&&authority.capabilities.includes\("classes.create"\)&&authority.capabilities.includes\("classes.edit"\)/);
 assert.match(workspace,/\(area==="docencia"\|\|area==="turmas"\)&&classManagement&&<DirectorClassManagement/);
 assert.match(workspace,/<TurmaAtribuirProfessoresModal/);
 assert.match(workspace,/permissions=\{assignmentPermissions\}/);
 assert.match(workspace,/area==="horarios"&&turma&&canEditTimetable&&<DirectorTimetableEditor/);
 assert.match(dashboard,/academicDashboardLinks\(schoolId,area=>canAccessDirectorArea\(authority,area\)/);
 const actions=src("components/layout/escola-admin/academic-dashboard-actions.ts");
 assert.match(actions,/\["turmas","Turmas"/);
 assert.match(actions,/\["professores","Professores"/);
 assert.match(src("components/layout/escola-admin/PedagogicalDashboardPresentation.tsx"),/<OperationsDashboardHeading title="Direção Pedagógica"/);
});

test("exact pedagogical menu projects canonical general-direction items without widening route authority",()=>{
 const authority:InstitutionalAuthority={userId:"u",schoolId:"s",membershipRole:"diretor_pedagogico",portal:"admin",approvedRouteTemplates:[],capabilities:["dashboard.read","academic.summary","curriculum.read","curriculum.manage","classes.read","teachers.read","teachers.assign","schedules.read","schedules.publish_initial","grades.read","grades.reopen","exams.read","exams.review","exams.approve"]};
 const nav=pedagogicalNavigation(authority,"s","u",true);
 const all=nav.flatMap(item=>[item,...(item.children??[])]);
 assert.equal(nav[0].href,"/escola/s/admin/dashboard");
 for(const label of ["Turmas & Classes","Professores","Operações Académicas","Horários & Calendário","Documentos","Configurações"]) {
   const general=sidebarConfig.operacoes!.find(i=>i.label===label)!;
   const actual=nav.find(i=>i.label===label)!;
   assert.ok(actual,label);assert.equal(actual.icon,general.icon);assert.equal(actual.section,general.section);
 }
 for(const item of all) {
   assert.doesNotMatch(item.href,/financeiro|admissoes|rematricula|funcionarios|comunicacao|assinatura|documentos-oficiais/);
   if(item.href.includes("/operacoes/")) {
     const area=directorRouteAlias(item.href.replace("/escola/s",""),authority.membershipRole);
     assert.ok(area,item.href);assert.ok(canAccessDirectorArea(authority,area));
   }
 }
 assert.equal(pedagogicalActiveHref("s","docencia"),"/escola/s/operacoes/professores");
 for(const area of ["turmas","professores","horarios","notas","provas","curriculo","reaberturas"])assert.ok(all.some(i=>i.href===pedagogicalActiveHref("s",area)),area);
 const withDocs=pedagogicalNavigation({...authority,capabilities:[...authority.capabilities,"documents.academic.read"]},"s","u",true);
 assert.ok(withDocs.find(i=>i.label==="Documentos")?.children?.some(c=>c.label==="Pautas"&&c.href==="/escola/s/operacoes/documentos-oficiais"));
 assert.equal(pedagogicalNavigation(authority,"other","u",true).length,0);
 assert.equal(pedagogicalNavigation(authority,"s","other",true).length,0);
 assert.equal(pedagogicalNavigation({...authority,membershipRole:"admin_financeiro"},"s","u",true).length,0);
 assert.equal(pedagogicalNavigation({...authority,capabilities:["dashboard.read"]},"s","u",false).length,1);
 assert.ok(!pedagogicalNavigation(authority,"s","u",false).some(i=>i.label==="Configurações"));
 const metrics=src("components/layout/escola-admin/AcademicDashboardMetrics.tsx");
 assert.match(metrics,/<DashboardMetricDialogCard/);
 const dialog=src("components/shared/DashboardMetricDialogCard.tsx");assert.match(dialog,/<OperationalMetricCard/);assert.match(dialog,/<PortalSheet/);
 assert.doesNotMatch(metrics,/financeiro|mensalidades|propinas/);
});

test("pedagogical lists share visual identity without importing administrative data readers",()=>{
 const route=src("app/escola/[id]/direccao/page.tsx");
 const teachers=src("components/institutional-access/DirectorAcademicTeacherList.tsx");
 const classes=src("components/institutional-access/DirectorTeacherAssignmentWorkspace.tsx");
 assert.match(route,/showTeachers \? <TeacherDirectoryScope[\s\S]*?<TeacherDirectoryPage/);
 assert.match(route,/import TeacherDirectoryPage from "@\/app\/escola\/\[id\]\/\(portal\)\/professores\/page"/);
 assert.match(route,/\[teacherRegistrationAllowed,teacherProfileRelease\]=showTeachers\?await Promise\.all\(\[[\s\S]*?readPedagogicalTeacherProfile\(db,escolaId\)/);
 const shared=src("app/escola/[id]/(portal)/professores/page.tsx");
 assert.match(shared,/usePedagogicalDirectoryScope\(\)/);
 assert.match(shared,/api\/secretaria\/professores\?\$\{params\}/);
 assert.match(shared,/academicScope \? pedagogical\?\.assignment/);
 assert.match(shared,/credentials: data.credentials_allowed === true/);
 assert.match(shared,/onRequirePasswordChange=\{academicScope \? undefined/);
 const api=src("app/api/secretaria/professores/route.ts");
 assert.match(api,/membershipRole === "diretor_pedagogico"[\s\S]*?capabilities.includes\("teachers.read"\)[\s\S]*?readAcademicTeachers\(s, escolaId/);
 assert.match(teachers,/readAcademicTeachers\(db,schoolId,\{q,page,pageSize:PAGE_SIZE\}\)/);
 assert.match(teachers,/result.page.hasMore/);
 assert.doesNotMatch(teachers,/fetch\(|\.from\(|email|telefone|numero_bi|last_login/);
 assert.match(teachers,/<AcademicTeacherCards/);
 assert.match(src("components/professores/AcademicTeacherCards.tsx"),/<ProfDetailDrawer/);
 assert.match(src("app/escola/[id]/(portal)/professores/page.tsx"),/TeacherDirectoryPresentation/);
 assert.match(src("components/professores/TeacherDirectoryPresentation.tsx"),/<TeacherCardIdentity/);
 assert.match(classes,/<SecretaryCardView academicOnly/);
 assert.match(src("components/secretaria/TurmasListClient.tsx"),/<SecretaryCardView/);
 assert.match(src("components/secretaria/TurmasListClient.tsx"),/<TurmaRow/);
 assert.match(src("components/secretaria/TurmaDirectoryTable.tsx"),/<ClassListIdentity/);
 assert.match(route,/\.eq\("escola_id",escolaId\)\.eq\("session_id",activeAssignmentYearId\)/);
 assert.match(classes,/closeGuardRef.current\?\.\(\)\)router.push\(teacherListHref\)/);
 assert.match(classes,/area!=="professores"[^\n]+<form[^\n]+\n[\s\S]*?<span>Pesquisar turma<\/span>/);
 assert.match(classes,/<select[^>]+name="turma"[^>]*>[\s\S]*?classes\.map/);
 assert.match(classes,/area==="professores"&&turma&&<TurmaAtribuirProfessoresModal[^\n]+isOpen embedded[^\n]+onBusyChange={setAssignmentBusy}/);
 assert.match(classes,/onChange={area==="professores"\?event=>selectAssignmentTurma/);
 assert.match(classes,/area!=="professores"&&area!=="horarios"&&canAssign&&assignmentTurma&&<TurmaAtribuirProfessoresModal/);
 assert.doesNotMatch(classes,/turma_q/);
 assert.doesNotMatch(route,/turma_q/);
 assert.match(route,/if\(showTeachers\)\{[\s\S]*?scopedClasses\(\)\.range\(offset,offset\+rosterSize-1\)[\s\S]*?data:classes/);
 assert.match(route,/const rosterRows=showTeachers\?\(assignmentClasses\?\.data\?\?\[\]\)/);
});

test("pedagogical settings overview uses the existing hub and exact ready academic destinations",()=>{
 const authority:InstitutionalAuthority={userId:"u",schoolId:"s",membershipRole:"diretor_pedagogico",portal:"admin",approvedRouteTemplates:[],capabilities:["dashboard.read","academic.settings.manage","calendar.read","calendar.manage","curriculum.read","curriculum.manage","classes.read","classes.create","classes.edit"]};
 const ready=new Set(["configuracao-calendario","oferta"] as const);
 const links=pedagogicalSettingsLinks(authority,"s","u",true,ready);
 assert.deepEqual(Object.keys(links).sort(),["avaliacao","calendario","estrutura","turmas"]);
 assert.deepEqual(pedagogicalSettingsLinks(authority,"s","u",false),{avaliacao:"/escola/s/operacoes/configuracoes/avaliacao"});
 assert.deepEqual(pedagogicalSettingsLinks(authority,"other","u",true,ready),{});
 assert.deepEqual(pedagogicalSettingsLinks(authority,"s","other",true,ready),{});
 assert.deepEqual(pedagogicalSettingsLinks({...authority,membershipRole:"diretor"},"s","u",true,ready),{});
 for(const suffix of ["/admin/configuracoes","/operacoes/configuracoes"])assert.equal(directorRouteAlias(suffix,"diretor_pedagogico"),"configuracoes");
 for(const suffix of ["/admin/configuracoes/financeiro","/operacoes/configuracoes/identidade","/operacoes/configuracoes/avancado"])assert.equal(directorRouteAlias(suffix,"diretor_pedagogico"),null);
 const nav=pedagogicalNavigation(authority,"s","u",true,ready);
 assert.equal(nav.find(i=>i.label==="Configurações")?.href,"/escola/s/operacoes/configuracoes");
 assert.match(src("app/escola/[id]/direccao/page.tsx"),/<SettingsHub escolaId=\{escolaId\} moduleLinks=\{settingsLinks\}/);
 const hub=src("components/escola/settings/SettingsHub.tsx");
 assert.match(hub,/getConfigModules\(\{ menu: true \}\).filter\(scoped\)/);
 assert.match(hub,/moduleLinks===undefined&&onOpenWizard/);
 assert.match(hub,/moduleLinks===undefined&&<div className="rounded-2xl border border-rose/);
});
