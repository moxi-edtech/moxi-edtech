import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {canAccessDirectorArea,directorRouteAlias,pedagogicalNavigation,pedagogicalActiveHref} from "../../src/lib/institutional-access/director-routes";
import type {InstitutionalAuthority} from "../../src/lib/institutional-access/authority-contract";
const src=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
const base:InstitutionalAuthority={userId:"u",schoolId:"s",membershipRole:"diretor_pedagogico",portal:"operacoes",approvedRouteTemplates:[],capabilities:["dashboard.read","academic.summary","curriculum.read","curriculum.manage"]};
test("agenda read authority does not authorize the independent calendar settings workspace",()=>{
 assert.equal(canAccessDirectorArea(base,"calendario"),false);
 const auth:InstitutionalAuthority={...base,capabilities:[...base.capabilities,"calendar.read"]};
 assert.equal(canAccessDirectorArea(auth,"calendario"),true);
 assert.equal(directorRouteAlias("/operacoes/calendario","diretor_pedagogico"),"calendario");
 assert.equal(directorRouteAlias("/admin/configuracoes/calendario","diretor_pedagogico"),"configuracao-calendario");
 assert.equal(canAccessDirectorArea(auth,"configuracao-calendario"),false);
 assert.ok(!pedagogicalNavigation(auth,"s","u",true,new Set(["configuracao-calendario"])).flatMap(i=>[i,...(i.children??[])]).some(i=>i.href.endsWith("/configuracoes/calendario")));
 assert.equal(pedagogicalActiveHref("s","calendario"),"/escola/s/operacoes/calendario");
 assert.ok(pedagogicalNavigation(auth,"s","u",true).some(i=>i.href==="/escola/s/operacoes/calendario"));
 assert.ok(!pedagogicalNavigation(base,"s","u",true).some(i=>i.href==="/escola/s/operacoes/calendario"));
 const route=src("app/escola/[id]/direccao/page.tsx");
 assert.match(route,/showCalendar&&\(!exactPedagogical\|\|!canAccessDirectorArea\(authority,"calendario"\)\)/);
 assert.match(route,/<SchoolCalendarAgenda[^>]+schoolId=\{escolaId\} readOnly=\{!authority.capabilities.includes\("calendar.manage"\)\} embedded/);
 const agenda=src("components/academico/SchoolCalendarAgenda.tsx");
 assert.match(agenda,/actions=\{readOnly\?undefined:/);
 assert.match(agenda,/\{!readOnly&&<ModalShell/);
 assert.match(agenda,/if \(readOnly\) return;/);
 assert.match(agenda,/params.set\("escola_id", schoolId\)/);
 assert.match(agenda,/json.context.escolaId !== schoolId/);
 const api=src("app/api/secretaria/calendario/route.ts");
 assert.match(api,/operation.pedagogical && requestedEscolaId && requestedEscolaId !== escolaId/);
 assert.match(api,/operation.pedagogical \? readPedagogicalAgenda\(supabase,escolaId,selectedYear.id\)/);
});
test("both academic dashboards render exactly one canonical metric grid, operations reuse its dialog",()=>{
 const general=src("components/layout/escola-admin/EscolaAdminDashboardData.tsx");
 const director=src("components/institutional-access/DirectorAcademicDashboard.tsx");
 const shared=src("components/layout/escola-admin/AcademicDashboardMetrics.tsx");
 const dialog=src("components/shared/DashboardMetricDialogCard.tsx");
 assert.match(general,/<AcademicDashboardMetrics counts=\{available\?stats:null\}/);
 assert.match(director,/<AcademicDashboardMetrics counts=\{counts\} scoped/);
 assert.match(shared,/operations-kpi-grid grid/);
 assert.match(shared,/<DashboardMetricDialogCard/);
 assert.match(dialog,/<OperationalMetricCard/);
 assert.match(dialog,/<PortalSheet/);
 assert.match(dialog,/Number.isSafeInteger\(value\)&&value>=0/);
 assert.match(dialog,/\{href&&<Link/);
 assert.match(src("components/layout/escola-admin/KpiSection.tsx"),/<DashboardMetricDialogCard/);
 assert.doesNotMatch(shared+dialog,/fetch\(|\.rpc\(|\.from\(/);
 assert.match(director,/rpc\("pedagogical_dashboard_v1"/);
 assert.doesNotMatch(director,/vw_admin_dashboard_counts|vw_admin_pending_turmas_count|financeiro|mensalidades/);
});
test("pending queues are capability-gated and missing counts never become zero",()=>{
 const director=src("components/institutional-access/DirectorAcademicDashboard.tsx");
 assert.match(director,/<OperacoesPainelHub[^>]+academicOnly/);
 assert.doesNotMatch(director,/db.from\("excecoes_pauta"\)/);
 assert.match(director,/canExams\?await db.from\("provas_pedagogicas"\)/);
 assert.match(director,/eq\("escola_id",schoolId\).eq\("estado","em_revisao"\)/);
 assert.match(director,/exams&&!exams.error\?count\(exams.count\):null/);
 assert.match(director,/evento_hoje_nome:canCalendar\?calendar.data.evento_hoje_nome:null/);
 const ui=src("components/layout/escola-admin/PedagogicalDashboardPresentation.tsx");
 assert.match(ui,/item.count===null\|\|item.count>0/);
 assert.match(ui,/item.count\?\?"—"/);
});

test("institutional dashboards share heading, overview, card grid and daily order",()=>{
 const general=src("components/layout/escola-admin/EscolaAdminDashboardContent.tsx");
 const pedagogical=src("components/layout/escola-admin/PedagogicalDashboardPresentation.tsx");
 const director=src("components/institutional-access/DirectorAcademicDashboard.tsx");
 const hub=src("components/layout/operacoes/OperacoesPainelHub.tsx");
 for(const ui of [general,pedagogical]){
  assert.match(ui,/<OperationsDashboardHeading/);
  assert.match(ui,/<OperationsDashboardAcademicSections/);
  const flow = ui.match(/"operations-dashboard-flow[^"]*"/)?.[0].slice(1,-1).split(/\s+/) ?? [];
  for(const token of ["operations-dashboard-flow","min-w-0","pb-10"]) assert.ok(flow.includes(token),token);
  if(ui===general) for(const token of ["w-full","max-w-full"]) assert.ok(flow.includes(token),token);
 }
 assert.ok(pedagogical.indexOf("{activity}")<pedagogical.indexOf("<QuickActionsSection"));
 const composition=src("components/layout/escola-admin/OperationsDashboardSections.tsx");
 assert.ok(composition.indexOf("{progress}")<composition.indexOf("{quickActions}"));
 assert.ok(composition.indexOf("{quickActions}")<composition.indexOf('<OperationsDashboardOverview title="Visão geral académica">'));
 assert.match(general,/<AcademicDashboardMetrics counts=\{error \|\| loading \? null : academicCounts \?\? null\}/);
 assert.match(general,/financialOnly=\{isOperacoes\}/);
 assert.match(general,/<GradeProgressCard escolaId=\{escolaId\} portalBase="operacoes"/);
 assert.match(src("components/layout/escola-admin/EscolaAdminDashboardData.tsx"),/academicCounts=\{academicCounts\}/);
 assert.match(src("components/layout/escola-admin/KpiSection.tsx"),/financePair \? kpis.slice\(2\) : kpis/);
 assert.match(director,/academicOnly dashboardLayout/);
 assert.match(hub,/const compactDashboard = dashboardLayout;/);
 assert.match(hub,/!academicOnly && !onlyReopen && <ModalShell open=\{aberto === "graficos"\}/);
 assert.match(pedagogical,/<QuickActionsSection/);
});


test("dashboard dialog triggers preserve the exact opener in both contexts",()=>{
 const hub=src("components/layout/operacoes/OperacoesPainelHub.tsx");
 assert.match(hub,/counterTrigger.current = event.currentTarget; setAberto\("foco"\)/);
 assert.match(hub,/aria-expanded=\{aberto === "foco"\}/);
 assert.match(src("components/shared/DashboardMetricDialogCard.tsx"),/event.currentTarget.focus\(\{preventScroll:true\}\)/);
});
