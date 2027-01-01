import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const src = new URL("../../src/", import.meta.url);
const load = (path) => readFileSync(new URL(path, src), "utf8");

test("Super Admin shares the reference portal inset once, at the layout boundary", () => {
  const layout = load("app/super-admin/layout.tsx");
  assert.match(layout, /import \{ PORTAL_PAGE_INSET \} from "@\/lib\/layout\/portal-page"/);
  assert.equal((layout.match(/\$\{PORTAL_PAGE_INSET\}/g) ?? []).length, 1);
  assert.match(layout, /<AppShell identityAdminReadEnabled=\{process\.env\.KLASSE_IDENTITY_ADMIN_READ === "true"\}>[\s\S]*data-testid="super-admin-page-frame"[\s\S]*<RequireSuperAdmin>\{children\}<\/RequireSuperAdmin>/);
  for (const path of ["app/secretaria/(portal-secretaria)/Dashboard.tsx", "components/layout/operacoes/OperacoesDashboard.tsx", "components/layout/escola-admin/EscolaAdminDashboard.tsx"]) {
    assert.match(load(path), /PORTAL_PAGE_INSET/, path);
  }
});

test("Super Admin route pages do not duplicate the shared page inset", () => {
  const root = new URL("app/super-admin/", src);
  const pages = readdirSync(root, { recursive: true }).filter(path => /(?:^|\/)page\.tsx$/.test(path));
  assert.ok(pages.length >= 25);
  for (const page of pages) {
    const content = readFileSync(new URL(page, root), "utf8");
    assert.doesNotMatch(content, /\bPORTAL_PAGE_(?:WIDE_|HORIZONTAL_)?INSET\b/, page);
    assert.doesNotMatch(content, /className="[^"]*min-h-screen[^"]*\bp-[468]\b/, page);
  }
});

test("Former competing page widths are removed without stripping card or dialog padding", () => {
  const cases = [
    ["app/super-admin/health/page.tsx", /max-w-7xl mx-auto/],
    ["app/super-admin/onboarding/page.tsx", /max-w-7xl mx-auto space-y-6/],
    ["app/super-admin/parceiros/page.tsx", /max-w-6xl mx-auto space-y-6/],
    ["app/super-admin/marketing/page.tsx", /max-w-6xl mx-auto space-y-6/],
    ["app/super-admin/comunicacao/page.tsx", /mx-auto max-w-4xl space-y-6/],
    ["app/super-admin/escolas/\u005bid\u005d/page.tsx", /max-w-7xl mx-auto/],
    ["app/super-admin/escolas/nova/page.tsx", /max-w-3xl mx-auto space-y-8/],
    ["app/super-admin/centros-formacao/novo/page.tsx", /mx-auto max-w-5xl space-y-6/],
    ["app/super-admin/usuarios/novo/page.tsx", /max-w-2xl mx-auto px-4/],
    ["app/super-admin/debug/page.tsx", /max-w-4xl mx-auto p-6/],
    ["app/super-admin/debug/email-preview/page.tsx", /max-w-5xl mx-auto p-6/],
    ["components/super-admin/escolas/SchoolsTableClient.tsx", /mx-auto w-full max-w-7xl px-4/],
    ["components/super-admin/UsuariosListClient.tsx", /max-w-7xl mx-auto px-6/],
    ["components/super-admin/escola-monitor/EscolaMonitor.tsx", /max-w-6xl mx-auto/],
  ];
  for (const [path, pattern] of cases) assert.doesNotMatch(load(path), pattern, path);
});

test("Super Admin route inventory has an explicit page-by-page review boundary", () => {
  const root = new URL("app/super-admin/", src);
  const pages = readdirSync(root, { recursive: true }).filter(path => /(?:^|\/)page\.tsx$/.test(path)).sort();
  const reviewed = [
    "page.tsx", "nova/page.tsx", "dashboard/page.tsx", "health/page.tsx",
    "diagnostics/page.tsx", "klasse-connect/page.tsx", "configuracoes/page.tsx", "debug/page.tsx", "debug/email-preview/page.tsx",
    "escolas/page.tsx", "escolas/nova/page.tsx", "escolas/[id]/page.tsx", "escolas/[id]/edit/page.tsx",
    "identidades/page.tsx", "usuarios/page.tsx", "usuarios/novo/page.tsx", "centros-formacao/page.tsx", "centros-formacao/novo/page.tsx",
    "crm/page.tsx", "analise/comercial/page.tsx", "onboarding/page.tsx", "marketing/page.tsx", "parceiros/page.tsx", "planos/page.tsx",
    "cobrancas/page.tsx", "subscricoes/page.tsx", "comissoes/page.tsx", "comunicacao/page.tsx",
    "operacoes-alunos/page.tsx", "fluxos/criacao-admin/page.tsx",
  ].sort();
  assert.deepEqual(pages, reviewed, "new or removed page needs design review");
  const identities = load("app/super-admin/identidades/page.tsx");
  assert.match(identities, /await identityAdminClient\(\)/);
  assert.match(identities, /<section className="space-y-5">/);
  assert.doesNotMatch(identities, /PORTAL_PAGE_INSET|\bmax-w-[^\s"]+\b/);
  for (const page of ["page.tsx", "comunicacao/page.tsx", "escolas/[id]/edit/page.tsx"]) {
    assert.doesNotMatch(load("app/super-admin/" + page), /className="(?:min-w-0 )?space-y-6 pb-(?:12|16|20)"/, page);
  }
  assert.match(load("app/super-admin/nova/page.tsx"), /redirect\("\/super-admin\/escolas\/nova"\)/);
  assert.match(load("app/super-admin/dashboard/page.tsx"), /redirect\("\/super-admin"\)/);
});
test("school table header and cells align; actions do not rely on hover", () => {
  const table = load("components/super-admin/escolas/SchoolsTable.tsx");
  const row = load("components/super-admin/escolas/SchoolRow.tsx");
  assert.match(table, /<th scope="col" className="py-3 px-4/);
  assert.match(row, /<td className="py-3 px-4"/);
  assert.match(table, /role="region" aria-label="Lista de escolas" tabIndex=\{0\}/);
  assert.doesNotMatch(row, /opacity-0 group-hover:opacity-100/);
});
test("multi-row tabs grow with their content and diagram inherits theme", () => {
  for (const path of ["health/page.tsx", "onboarding/page.tsx"]) {
    assert.match(load("app/super-admin/" + path), /<TabsList className="grid h-auto w-full grid-cols-2/, path);
  }
  const diagram = load("app/super-admin/fluxos/criacao-admin/flow-diagram.css");
  assert.match(diagram, /fill: var\(--card\)/);
  assert.match(diagram, /color: var\(--foreground\)/);
  assert.match(load("app/super-admin/fluxos/criacao-admin/page.tsx"), /klasse-super-admin-flow/);
});

 test("KLASSE Connect uses the shared frame and responsive metric layout", () => {
  const page = load("app/super-admin/klasse-connect/page.tsx");
  assert.match(page, /<section className="min-w-0 space-y-5">/);
  assert.match(page, /<header className="flex flex-wrap items-center justify-between gap-3">/);
  assert.match(page, /grid grid-cols-2 gap-3 lg:grid-cols-3/);
  assert.match(page, /<ConnectDiagnostics\s*\/>/);
  assert.doesNotMatch(page, /PORTAL_PAGE_(?:WIDE_|HORIZONTAL_)?INSET|className="[^"]*\bmax-w-[^\s"]+\b/);
});
