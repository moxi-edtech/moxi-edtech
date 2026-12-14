import * as React from "react";
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {renderToStaticMarkup} from "react-dom/server";
import OperationalFocusSection from "../../src/components/layout/escola-admin/OperationalFocusSection";
import {ComplianceBadge} from "../../src/components/professores/TeacherDirectoryPresentation";
Object.assign(globalThis,{React});
const src=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
test("academic focus reuses focus cards without receiving an operational financial snapshot",()=>{
 const html=renderToStaticMarkup(<OperationalFocusSection escolaId="s" academicItems={[
  {key:"turmas",label:"Turmas pendentes",count:2,description:"Turmas a validar",href:"/turmas"},
  {key:"horarios",label:"Sem horário publicado",count:null,description:"Turmas activas",href:"/horarios"}
 ]}/>);
 assert.match(html,/Turmas pendentes/);
 assert.match(html,/Sem horário publicado/);
 assert.match(html,/—/);
 assert.doesNotMatch(html,/Cobranças Pendentes|Admissões Pendentes|Matrículas Pendentes|Em Atraso|Bloqueios de Setup/);
});
test("restricted shortcuts reuse modal shell and the existing CAS writer, never legacy schedule writes",()=>{
 const director=src("components/institutional-access/DirectorAcademicDashboard.tsx");
 const ui=src("components/layout/escola-admin/PedagogicalDashboardPresentation.tsx");
 const quick=src("components/layout/escola-admin/QuickActionsSection.tsx");
 const workspace=src("components/institutional-access/DirectorTimetableModalWorkspace.tsx");
 assert.match(director,/link.area==="horarios"\|\|link.area==="provas"/);
 assert.match(ui,/<QuickActionsSection/);
 assert.match(quick,/!academicActions && <ExpedienteDashboardCard/);
 assert.match(quick,/activeAction\?\.key === "horarios" && portalBase === "operacoes" && <ScopedHorarioWorkspace/);
 assert.match(quick,/!academicActions && activeAction\?\.key === "recebimentos"/);
 assert.match(workspace,/<HorariosWorkspace/);
 assert.match(workspace,/<DirectorTimetableEditor/);
 assert.doesNotMatch(workspace,/HorarioDataProvider|method:"POST"|sessionStorage/);
});
test("teacher compliance is requested by the RPC identity domain and unknown is not OK",()=>{
 const api=src("app/api/secretaria/professores/route.ts");
 assert.match(api,/new Set\(legacyProfessorByProfile.values\(\)\)/);
 assert.match(api,/complianceByProfileId.get\(p.user_id\) \?\? null/);
 assert.match(renderToStaticMarkup(<ComplianceBadge status="UNAVAILABLE"/>),/Indisponível/);
 assert.match(renderToStaticMarkup(<ComplianceBadge status="OK"/>),/>OK</);
});
test("notification dispatchers no longer use an anonymous fallback",()=>{
 for(const role of ["Admin","Financeiro","Professor","Secretaria"]){
  const d=src("lib/notificacoes/dispatch"+role+"Notificacao.ts");
  assert.match(d,/supabase \?\? await supabaseServerTyped/);
  assert.match(d,/!supabase && !\(await client.auth.getUser\(\)\).data.user/);
  assert.doesNotMatch(d,/getSupabaseServerClient|service_role/);
 }
});

test("shared atomic timetable editor uses exact current authority for both directors",()=>{
 const route=src("app/api/escolas/[id]/horarios/quadro/route.ts");
 assert.match(route,/readInstitutionalAuthority\(supabase, schoolId, actor\)/);
 assert.match(route,/authority.capabilities.includes\('schedules.manage'\)/);
 assert.match(route,/authority.membershipRole\)/);
 assert.equal((route.match(/!await canUseAtomicTimetableEditor\(supabase,escolaIdResolved,user.id\)/g)??[]).length,2);
 const quick=src("components/layout/escola-admin/QuickActionsSection.tsx");
 assert.match(quick,/advancedHref=\{!scopedTimetable\?/);
});

test("grade HTTP path has one atomic call and no direct idempotency-table access",()=>{
 const api=src("app/api/professor/notas/route.ts");
 assert.match(api,/supabase.rpc\('klasse_professor_grade_save_v1'/);
 assert.match(api,/p_request_key: requestedKey/);
 assert.match(api,/p_ano_letivo_id: academicContext.anoLetivoId/);
 assert.doesNotMatch(api,/\.from\('idempotency_keys'\)|ownsIdempotencyLock|mutationCommitted/);
});
