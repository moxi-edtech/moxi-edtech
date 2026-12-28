import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const src=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
test("academic dossier is scoped and returns before full financial RPC and enrichment",()=>{
 const loader=src("lib/aluno/load-dossier-data.ts");
 const branch=loader.slice(loader.indexOf("async function readAcademicDossier"),loader.indexOf("const { data: raw, error }"));
 assert.match(branch,/klasse_auth_session_live/);
 assert.match(branch,/isPedagogicalDossierRole\(membership.data/);
 assert.match(branch,/\.eq\("escola_id",school\)\.eq\("id",student\)/);
 assert.match(branch,/\.eq\("escola_id",school\)\.eq\("aluno_id",student\)/);
 assert.match(branch,/historico_anos/);
 assert.doesNotMatch(branch,/\.from\("(mensalidades|pagamentos|servico_pedidos)"\)|rpc\("get_aluno_dossier|loadIssuedMonthlyReceipts\(/);
 assert.match(loader,/get_aluno_dossier_contextual/);
 assert.match(loader,/loadIssuedMonthlyReceipts\(/);
});
test("legacy admin academic projection derives from verified K12 membership, not route alone",()=>{
 const page=src("components/aluno/AlunoPerfilPage.tsx");
 assert.ok(page.indexOf('.from("escola_users")')<page.indexOf("const loaded ="));
 assert.match(page,/role==="admin" && isPedagogicalDossierRole\(member\?\.papel,member\?\.tenant_type\)/);
 assert.match(page,/if\(!pedagogical\)\{[\s\S]*?requireRoleInSchool/);
 assert.match(page,/slotFinanceiro=\{pedagogical\?null:/);
 assert.match(page,/slotMatricula=\{privateProjection\?[\s\S]*?<AcademicClassOrganization schoolId=\{resolvedEscolaId\} studentId=\{alunoId\}\/>[\s\S]*?:pedagogical\?null:<CurrentYearEnrollmentPanel/);
 assert.match(page,/slotDocumentos=\{pedagogical\?null:/);
 assert.match(page,/!pedagogical&&smsFeature/);
 assert.match(page,/!pedagogical && canManageBolsa/);
});
test("direct query-tab opens only the scoped academic enrollment slot, never administrative slots",()=>{
 const tabs=src("components/aluno/DossierTabs.tsx");
 assert.match(tabs,/visibleTabs=tabs.filter\(tab=>!pedagogical\|\|\(tab.id==="matricula"&&Boolean\(slotMatricula\)\)\|\|\["perfil","historico","historico_transitado","frequencia","notas"\]/);
 assert.match(tabs,/requestedTab === "matricula" && Boolean\(slotMatricula\)/);
 assert.match(tabs,/visibleTabs.some\(tab=>tab.id===active\)\?active:"perfil"/);
 assert.match(tabs,/slots\[visibleActive\]/);
 assert.match(src("components/aluno/DossierHeader.tsx"),/!pedagogical && <DossierAcoes/);
 assert.match(src("components/aluno/DossierSeccoes.tsx"),/pedagogical \? renderValue\(p.responsavel_tel\)/);
 assert.match(src("components/aluno/DossierSeccoes.tsx"),/open&&<HistoricalDisciplineResultsPanel/);
});
test("shared academic overview uses exact authority and bounded private readers, never mixed raw job tables",()=>{
 const page=src("app/secretaria/(portal-secretaria)/operacoes-academicas/page.tsx");
 assert.match(page,/K12_ADMIN_ROLE_GROUP.some/);
 assert.match(page,/readInstitutionalAuthority\(s,escolaId,auth.user!.id\)/);
 assert.match(page,/canAccessDirectorArea\(authority,"visao-academica"\)/);
 assert.match(page,/const legacyReaders=\(\)=>/);
 assert.match(page,/exactPedagogical\?await Promise.all/);
 assert.match(page,/canClose&&selectedTipo!=="documentos"\?scopedClosure/);
 assert.match(page,/canDocs&&selectedTipo!=="fechamento"\?scopedDocuments/);
 assert.match(page,/klasse_pedagogical_closure_overview_v1/);
 assert.match(page,/klasse_pedagogical_job_metadata_v1/);
 assert.match(page,/!backend\?\.privacy\|\|!backend.documentJobsYear/);
 assert.match(page,/!pedagogical && <NextYearFlowCard/);
 assert.match(page,/!exactPedagogical && <section/);
 assert.match(page,/!exactPedagogical&&!failedRead&&total/);
 assert.match(src("app/escola/[id]/direccao/page.tsx"),/<OperacoesAcademicasPage/);
});
test("pedagogical shell mounts only capability-gated academic search",()=>{
 const bar=src("components/layout/klasse/Topbar.tsx");
 assert.match(bar,/const searchMode = resolveTopbarSearchMode\(portal, academicSearch\);/);
 assert.match(bar,/showCommandCenter = searchMode !== "off"/);
 assert.match(bar,/academicOnly=\{searchMode === "academic"\}/);
 assert.match(bar,/searchMode === "academic" \|\| \(searchMode === "legacy"/);
});
test("historical read retains explicitly scoped school",()=>{
 assert.match(src("components/aluno/DossierHistoricoTransitadoSection.tsx"),/escola_id="\+encodeURIComponent\(escolaId\)/);
 assert.match(src("app/api/secretaria/alunos/[id]/historico-transitado/route.ts"),/resolveRouteContext\(params.data.id,parsedQuery.data.escola_id\)/);
 assert.match(src("app/api/secretaria/alunos/[id]/historico-transitado/route.ts"),/resolveRouteContext\(params.data.id,parsedBody.data.escola_id\)/);
});

test("private academic search cannot open administrative context, reuse cache or legacy fallback",()=>{
 const page=src("app/escola/[id]/direccao/page.tsx");
 assert.match(page,/academicSearch=exactPedagogical&&authority.capabilities.includes\("students.read"\)/);
 assert.match(page,/readPedagogicalBackendContract\(db,escolaId,authority.userId\)/);
 assert.ok(page.includes("showStudent&&query.aluno!==undefined&&!studentId"));
 assert.ok(page.includes("showStudent ? !academicSearch ?"));
 assert.match(page,/<BalcaoWorkspace key=\{studentId\} open academicOnly/);
 const hook=src("hooks/useGlobalSearch.ts");
 assert.match(hook,/if \(academicOnly\) return \["aluno"\]/);
 assert.match(hook,/academicOnly \? undefined : searchCache.get/);
 assert.match(hook,/!academicOnly && !append && resolvedTypes.every/);
 assert.match(hook,/if\(academicOnly\)\{setRecentResults\(\[\]\);return;\}/);
 const palette=src("components/CommandPalette.tsx");
 assert.match(palette,/if\(academicOnly\)return \[\]/);
 assert.match(palette,/enabled=\{!academicOnly && open/);
 assert.match(palette,/if\(academicOnly\)\{[\s\S]*?direccao\?area=alunos&aluno=/);
});
test("exact pedagogical dossier uses checked RPC, not raw private table reads or financial enrichment",()=>{
 const loader=src("lib/aluno/load-dossier-data.ts");
 const branch=loader.slice(loader.indexOf("async function readPrivateAcademicDossier"),loader.indexOf("export async function loadAlunoDossierData"));
 assert.match(branch,/readInstitutionalAuthority\(supabase,school,actor\)/);
 assert.match(branch,/authority.capabilities.includes\("students.read"\)/);
 assert.match(branch,/if\(!contract\?\.students\)/);
 assert.match(branch,/get_aluno_dossier_contextual/);
 assert.match(branch,/data.academic_only!==true\|\|data.financeiro!==null/);
 assert.doesNotMatch(branch,/\.from\(|loadLegacyCompetencies\(|loadIssuedMonthlyReceipts\(/);
 assert.match(src("components/aluno/AlunoPerfilPage.tsx"),/slotHistoricoTransitado=\{privateProjection\?null:/);
 assert.match(src("components/aluno/DossierTabs.tsx"),/!privateProjection\|\|tab.id!=="historico_transitado"/);
});
