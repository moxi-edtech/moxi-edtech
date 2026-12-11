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
 assert.match(route,/exactPedagogical&&query.area===undefined/);
 assert.match(route,/<DirectorAcademicDashboard/);
 assert.match(route,/activeHref=\{exactPedagogical\?activeHref:undefined\}/);
 assert.match(route,/aria-label="Navegação académica"/);
 assert.match(data,/rpc\("pedagogical_dashboard_v1"/);
 assert.match(data,/<PedagogicalDashboardPresentation/);
 assert.doesNotMatch(data,/vw_admin_dashboard_counts|klasse_dashboard_core_v1|financeiro|mensalidades/);
 assert.match(presentation,/<PortalCulturalSignature/);
 assert.match(presentation,/<EstadoVitalBanner/);
 assert.match(src("components/layout/escola-admin/EscolaAdminDashboardData.tsx"),/<PedagogicalDashboardPresentation/);
});

test("exact pedagogical director uses the shared dashboard presentation and scoped metrics",()=>{
 const route=src("app/escola/[id]/direccao/page.tsx");
 const data=src("components/institutional-access/DirectorAcademicDashboard.tsx");
 const presentation=src("components/layout/escola-admin/PedagogicalDashboardPresentation.tsx");
 assert.match(route,/exactPedagogical&&query.area===undefined/);
 assert.match(route,/<DirectorAcademicDashboard/);
 assert.match(route,/activeHref=\{exactPedagogical\?activeHref:undefined\}/);
 assert.match(route,/aria-label="Navegação académica"/);
 assert.match(data,/rpc\("pedagogical_dashboard_v1"/);
 assert.match(data,/<PedagogicalDashboardPresentation/);
 assert.doesNotMatch(data,/vw_admin_dashboard_counts|klasse_dashboard_core_v1|financeiro|mensalidades/);
 assert.match(presentation,/<PortalCulturalSignature/);
 assert.match(presentation,/<EstadoVitalBanner/);
 assert.match(src("components/layout/escola-admin/EscolaAdminDashboardData.tsx"),/<PedagogicalDashboardPresentation/);
});
