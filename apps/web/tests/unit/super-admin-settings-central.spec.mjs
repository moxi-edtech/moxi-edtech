import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const read = name=>readFileSync(new URL("../../src/"+name,import.meta.url),"utf8");
test("one central school selector feeds actual existing configuration forms",()=>{
 const page=read("app/super-admin/configuracoes/page.tsx");
 assert.equal((page.match(/id="settings-school"/g)||[]).length,1);
 assert.equal((page.match(/fetch\(`\/api\/super-admin\/escolas\/list\?/g)||[]).length,2);
 for(const component of ["SchoolPlanSettings","SchoolOperatingProfileSettings","AcademicYearReleaseSettings","ConnectProvisioning","ConnectAutomationPolicy","SchoolWhatsAppSettings","FiscalProviderAdminTab","FiscalModuleTab","SchoolAiSettings","PlanosComerciaisClient","CommercialSettingsPanel"])assert.match(page,new RegExp("<"+component+"\\b"));
 assert.match(page,/SettingsGuardContext.Provider/);
 for(const component of ["ConnectProvisioning","ConnectAutomationPolicy","health/FiscalProviderAdminTab","health/FiscalModuleTab"]) {
  const source=read("components/super-admin/"+component+".tsx");
  assert.doesNotMatch(source,/\/api\/super-admin\/escolas\/list|Seleccionar escola|ModalShell/);
  assert.match(source,/useWorkspaceGuard/);
 }
});
test("old operational views no longer render competing settings forms",()=>{
 for(const [file,forms] of [
  ["app/super-admin/health/page.tsx",["FiscalProviderAdminTab","FiscalModuleTab"]],
  ["app/super-admin/klasse-connect/page.tsx",["ConnectProvisioning","ConnectAutomationPolicy"]],
  ["components/super-admin/escola-monitor/SchoolMonitorWorkspace.tsx",["EscolaSettingsClient","SchoolOperatingProfileSettings"]],
  ["app/super-admin/escolas/[id]/edit/page.tsx",["EscolaSettingsClient","SchoolOperatingProfileSettings","AcademicYearReleaseSettings"]],
  ["components/super-admin/subscricoes/SubscricoesCockpitClient.tsx",["CommercialSettingsPanel"]],
 ]) {
  const source=read(file);
  assert.match(source,/super-admin\/configuracoes/);
  for(const form of forms)assert.doesNotMatch(source,new RegExp("<"+form+"\\b"));
 }
 assert.match(read("app/super-admin/planos/page.tsx"),/redirect\("\/super-admin\/configuracoes\?section=planos"\)/);
 assert.doesNotMatch(read("components/super-admin/escola-monitor/EscolaMonitor.tsx"),/ai_school_settings|\/providers\x60|togglePortalAluno/);
 assert.doesNotMatch(read("components/super-admin/subscricoes/SubscricoesCockpitClient.tsx"),/\/api\/super-admin\/subscricoes\/config/);
});
test("portal and plan use existing writer independently; fiscal remains gated",()=>{
 const form=read("components/super-admin/EscolaSettingsClient.tsx");
 assert.match(form,/kind === "plan" \? \{ plano \} : \{ aluno_portal_enabled: alunoPortalEnabled \}/);
 assert.match(form,/method: 'POST'/);
 assert.match(read("app/api/super-admin/fiscal/central/route.ts"),/FISCAL_ADMIN_SANDBOX!=="1"/);
 assert.match(read("app/super-admin/layout.tsx"),/<RequireSuperAdmin>/);
});

test("visited panels retain identity and fiscal revalidation preserves live content",()=>{
 const central=read("app/super-admin/configuracoes/page.tsx");
 assert.match(central,/RetainedSettingsPanel/);
 assert.match(central,/hidden=\{!visible\}/);
 assert.match(central,/previous\.includes\(key\) \? previous : \[\.\.\.previous, key\]/);
 assert.doesNotMatch(central,/panelRevision|router\.refresh|location\.reload/);
 for(const name of ["FiscalProviderAdminTab","FiscalModuleTab"]){
  const component=read("components/super-admin/health/"+name+".tsx");
  assert.doesNotMatch(component,/setSnapshot\(null\)/);
 }
 const provider=read("components/super-admin/health/FiscalProviderAdminTab.tsx");
 assert.match(provider,/body\.action==="activate"\|\|body\.action==="disable"/);
 assert.match(provider,/expectedActive:form\.expectedActive/);
 const module=read("components/super-admin/health/FiscalModuleTab.tsx");
 assert.match(module,/expected_revision: form\.expectedRevision/);
 assert.match(module,/\[school, range, revision, connectionRevision\]/);
 const automation=read("components/super-admin/ConnectAutomationPolicy.tsx");
 assert.match(automation,/change\.action==="limit"\|\|draft===previous\?confirmed:draft/);
});

test("bounded school search and direct resolution are independent of the first page",()=>{
 const route=read("app/api/super-admin/escolas/list/route.ts");
 assert.match(route,/mode === 'settings-target'/);
 assert.match(route,/base\.eq\('id', schoolId\)\.maybeSingle\(\)/);
 assert.match(route,/limit: pageSize \+ 1, offset, order/);
 assert.match(route,/items\.slice\(0, pageSize\)/);
 const page=read("app/super-admin/configuracoes/page.tsx");
 assert.match(page,/schoolId:school/);
 assert.match(page,/selectedSchool\?\.id === school \|\| !!listedSchool/);
});

test("first institutional profile is intentional; a failed read is not an empty profile",()=>{
 const profile=read("components/super-admin/SchoolOperatingProfileSettings.tsx");
 assert.match(profile,/if \(!response\.ok \|\| payload\?\.ok !== true \|\| !Array\.isArray\(payload\.profiles\)\)/);
 assert.match(profile,/const current = payload\.profiles\.find/);
 assert.match(profile,/setProfile\(current \?\? emptyProfile\(\)\)/);
 assert.match(profile,/school_sector: "", regulatory_profile: "", finance_model: ""/);
 assert.match(profile,/if \(saveLock\.current \|\| loading \|\| !profile \|\| !valid \|\| reason\.trim\(\)\.length < 3 \|\| !confirm\)/);
 assert.match(profile,/setSavedProfile\(confirmedProfile\)/);
 assert.match(profile,/Tentar novamente/);
});

test("institutional email uses the existing Resend configuration without a second switch",()=>{
 const page=read("app/super-admin/configuracoes/page.tsx");
 const ui=read("components/super-admin/settings/SchoolServiceSettings.tsx");
 const route=read("app/api/super-admin/mailer/settings/route.ts");
 assert.match(page,/id:"email",name:"E-mail",icon:Mail,scope:"global"/);
 assert.match(ui,/fetch\("\/api\/super-admin\/mailer\/settings"/);
 assert.match(route,/requireSuperAdminRoute/);
 assert.match(route,/getInstitutionalEmailSettings\(\)/);
 assert.doesNotMatch(route,/export async function (POST|PUT|PATCH|DELETE)|sendMail\(|RESEND_API_KEY/);
});

test("provider API setup is central, write-only and isolated from activation",()=>{
 const page=read("app/super-admin/configuracoes/page.tsx");
 const ui=read("components/super-admin/health/FiscalIssuerSettings.tsx");
 const route=read("app/api/super-admin/fiscal/configuracao/route.ts");
 assert.match(page,/<FiscalIssuerSettings school=\{school\}/);
 assert.match(ui,/type="password"/);
 assert.doesNotMatch(ui,/\/api\/super-admin\/escolas\/list|Seleccionar escola|ModalShell/);
 assert.match(ui,/useWorkspaceGuard\("fiscal-api-configuration",saving\|\|!!testing,editing\)/);
 assert.match(route,/requireSuperAdminRoute/);
 assert.match(route,/p_sealed_key:sealed/);
 assert.doesNotMatch(route,/p_api_key|p_secret|fetch\(/);
 assert.doesNotMatch(route,/activate|fiscal_provider_admin_command_sandbox/);
});
