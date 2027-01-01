import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const read = name=>readFileSync(new URL("../../src/"+name,import.meta.url),"utf8");
test("one central school selector feeds actual existing configuration forms",()=>{
 const page=read("app/super-admin/configuracoes/page.tsx");
 assert.equal((page.match(/id="settings-school"/g)||[]).length,1);
 assert.equal((page.match(/fetch\("\/api\/super-admin\/escolas\/list"/g)||[]).length,1);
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
