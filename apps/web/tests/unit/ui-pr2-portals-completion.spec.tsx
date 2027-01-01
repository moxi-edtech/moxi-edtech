import * as React from "react";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ProfessorIntervencoesSkeleton, ProfessorAtividadeDetalheSkeleton } from "../../src/components/professor/ProfessorLoadingSkeletons";

const code = (relative: string) => readFileSync(new URL(`../../src/${relative}`, import.meta.url), "utf8");

test("professor intervention and activity loading match real cards, with screen reader status and reduced motion", () => {
  for (const Component of [ProfessorIntervencoesSkeleton, ProfessorAtividadeDetalheSkeleton]) {
    const html = renderToStaticMarkup(<Component />);
    assert.match(html, /role="status"/);
    assert.match(html, /aria-busy="true"/);
    assert.match(html, /motion-safe:animate-pulse/);
    assert.match(html, /aria-hidden="true"/);
    assert.doesNotMatch(html, /class="animate-pulse/);
  }
});

test("teacher interventions and activity details reuse canonical page inset rather than fixed backdrop or duplicate margins", () => {
  for (const path of ["app/professor/intervencoes/page.tsx", "app/professor/atividades/[id]/page.tsx"]) {
    const src = code(path);
    assert.match(src, /PORTAL_PAGE_INSET/);
    assert.doesNotMatch(src, /bg-\[#f8fafc\]|rounded-3xl/);
  }
  const activity = code("app/professor/atividades/[id]/page.tsx");
  assert.match(activity, /Voltar às actividades/);
  assert.match(activity, /<ProfessorAtividadeDetalheSkeleton\s*\/>/);
  const interventions = code("app/professor/intervencoes/page.tsx");
  assert.match(interventions, /<ProfessorIntervencoesSkeleton\s*\/>/);
  assert.match(interventions, /disabled=\{updatingId === item.id \|\| item.status === "concluida"\}/);
});

test("student dashboard fallback stays announced and respects reduced-motion preferences", () => {
  const source = code("app/(portal-aluno)/aluno/dashboard/page.tsx");
  assert.match(source, /aria-busy="true"/);
  assert.match(source, /motion-safe:animate-pulse/);
  assert.match(source, /<DashboardLoader\s*\/>/);
});

test("secretary dashboard skeletons are accessible, theme-aware and non-blocking", () => {
  const skeleton = code("app/secretaria/(portal-secretaria)/DashboardSkeleton.tsx");
  const dashboard = code("app/secretaria/(portal-secretaria)/Dashboard.tsx");
  assert.match(skeleton, /aria-label="A carregar painel da Secretaria"/);
  assert.match(skeleton, /aria-busy="true"/);
  assert.match(skeleton, /motion-safe:animate-pulse/);
  assert.doesNotMatch(skeleton, /rounded-2xl|space-y-8 animate-pulse/);
  assert.match(dashboard, /A carregar resumo de caixa/);
  assert.match(dashboard, /aria-label="A carregar fichas incompletas e avisos" aria-busy="true"/);
  assert.match(dashboard, /escolaId && !currentProductivity \? \([\s\S]*?<OperationalMetricSkeleton/);
  assert.doesNotMatch(dashboard, /<MinhaProdutividade/);
  assert.match(dashboard, /A carregar formulário/);
});

test("financial workspace uses a single class-first pricing experience", () => {
  const source = code("app/escola/[id]/(portal)/financeiro/tabelas-mensalidade/MensalidadesPrecosWorkspace.tsx");
  const pricing = code("components/financeiro/PropinasPrecosClient.tsx");
  assert.match(source, /PORTAL_PAGE_INSET/);
  assert.match(source, /<PropinasPrecosClient/);
  assert.match(pricing, /aria-pressed=\{tab === t.id\}/);
  assert.match(pricing, /fetchSchoolSessions\(escolaId\)/);
  assert.match(pricing, /expected_updated_at/);
  assert.match(pricing, /create_only: true/);
  assert.doesNotMatch(pricing, /tabelas-mensalidade\/apply/);
  assert.match(pricing, /<ReaplicarPrecoModal/);
  assert.match(pricing, /<CalendarioCobrancaClient/);
  const reprice = code("components/financeiro/ReaplicarPrecoModal.tsx");
  assert.match(reprice, /token:preview\?\.token/);
  const policy = code("components/financeiro/DescontosAtrasosClient.tsx");
  assert.match(policy, /Desconto para irmãos/);
  assert.match(policy, /Bloquear o portal do aluno/);
  assert.match(policy, /disabled=\{saving \|\| !dirty \|\| !valid \|\| !policyConfirmed\}/);
  assert.match(policy, /if \(loadError\) return/);
  const policyRoute = code("app/api/escola/[id]/admin/configuracoes/financeiro/route.ts");
  assert.doesNotMatch(policyRoute, /valor_mensalidade:\s*0/);
  assert.doesNotMatch(policyRoute, /valor_matricula:\s*0/);
});

test("school communications preserves QR pairing while configuration belongs to the Central", () => {
  const source = code("app/escola/[id]/(portal)/admin/configuracoes/comunicacao/page.tsx");
  const route = code("app/api/escola/[id]/admin/configuracoes/comunicacao/route.ts");
  const central = code("components/super-admin/settings/SchoolServiceSettings.tsx");
  assert.doesNotMatch(source, /saveConfig|waha-display-name|waha-provider-status|waha-session-name|waha-fallback-phone/);
  assert.doesNotMatch(route, /export\s+async\s+function\s+(POST|PUT|PATCH|DELETE)/);
  assert.match(source, /onClick=\{loadQr\}/);
  assert.match(source, /aspect-square h-auto w-full max-w-64/);
  assert.match(source, /PORTAL_PAGE_INSET/);
  assert.match(central, /SchoolWhatsAppSettings/);
  assert.match(central, /providerType: "whatsapp_waha"/);
  assert.match(central, /expected: revision.current/);
  assert.match(central, /useWorkspaceGuard\("whatsapp-school", busy, dirty\)/);
  for (const label of ["Nome", "Limite diário", "Limite mensal", "Telefone alternativo"]) {
    assert.match(central, new RegExp('<label[^>]*>' + label + '<input'));
  }
});

test("teacher grading and calendar preserve their operational logic with the canonical page geometry", () => {
  const grade = code("components/professor/ProfessorGradesWorkspace.tsx");
  const calendar = code("components/professor/ProfessorCalendarWorkspace.tsx");
  for (const src of [grade, calendar]) assert.match(src, /PORTAL_PAGE_INSET/);
  assert.match(grade, /import \{ PORTAL_PAGE_INSET \} from "@\/lib\/layout\/portal-page"/);
  assert.match(grade, /resolveGradeEntryAvailability\(/);
  assert.match(grade, /const notasBloqueadas = !gradeAvailability.canWrite/);
  assert.match(calendar, /<ProfessorCalendarSkeleton/);
});

test("pricing and catalogue share a canonical workspace; old routes redirect",()=>{
 const workspace=code("app/escola/[id]/(portal)/financeiro/tabelas-mensalidade/MensalidadesPrecosWorkspace.tsx");
 assert.match(workspace,/<CatalogoTaxasClient/);
 assert.match(workspace,/canManageCatalog/);
 assert.match(workspace,/<DescontosAtrasosClient/);
 for(const path of ["admin/configuracoes/financeiro","operacoes/configuracoes/financeiro","admin/configuracoes/mensalidades","operacoes/configuracoes/mensalidades","financeiro/configuracoes/precos"])
  assert.equal(existsSync(new URL("../../src/app/escola/[id]/(portal)/"+path+"/page.tsx",import.meta.url)),false,path);
 const catalog=code("components/financeiro/CatalogoTaxasClient.tsx");
 assert.doesNotMatch(catalog,/Math\.max\(0, Number/);
 assert.match(catalog,/failed\.push/);
 const pricing=code("components/financeiro/PropinasPrecosClient.tsx");
 assert.match(pricing,/defaultRule/);
});
