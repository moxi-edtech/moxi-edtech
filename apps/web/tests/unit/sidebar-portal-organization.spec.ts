import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { sidebarConfig, isAcademicSidebarItemVisible } from "../../src/lib/sidebarNav";

const expected = {
  admin: [
    ["", "Dashboard"],
    ["Gestão escolar", "Alunos", "Turmas", "Professores"],
    ["Académico", "Currículos", "Horários", "Académico", "Virada do ano letivo", "Central de provas", "Documentos"],
    ["Gestão", "Mapa de aproveitamento", "Configurações pedagógicas"],
  ],
  secretaria: [
    ["", "Dashboard"],
    ["Gestão escolar", "Alunos", "Matrículas", "Turmas", "Professores", "Acesso ao Portal"],
    ["Académico", "Operações Acadêmicas", "Horários", "Calendário"],
    ["Financeiro", "Propinas", "Recebimentos", "Fecho diário"],
    ["Documentação", "Documentos Oficiais"],
    ["Comunicação", "Comunicações"],
    ["Gestão", "Relatórios", "Histórico de Importações", "Exportações"],
  ],
  financeiro: [
    ["", "Dashboard"],
    ["Operações", "Pagamentos"],
    ["Gestão financeira", "Tabelas", "Relatórios"],
    ["Gestão escolar", "Turmas & Alunos"],
  ],
} as const;

for (const role of Object.keys(expected) as (keyof typeof expected)[]) {
  test(role + " preserves the dashboard and contiguous institutional sections", () => {
    const items = sidebarConfig[role]!;
    assert.deepEqual(items.map(item => [item.section ?? "", item.label]),
      expected[role].flatMap(([section, ...labels]) => labels.map(label => [section, label])));
  });
}

test("admin retains the existing conditional academic rollover menu", () => {
  const wizard = sidebarConfig.admin!.find(item => item.label === "Virada do ano letivo");
  assert.equal(wizard?.whenAcademicYearRollover, true);
});

test("admin shell displays Direcção Pedagógica without changing its internal role", () => {
  const shell = readFileSync(new URL("../../src/components/layout/klasse/AppShell.tsx", import.meta.url), "utf8");
  assert.match(shell, /admin: \{ title: "Direcção Pedagógica", subtitle: "Portal pedagógico" \}/);
  assert.ok(sidebarConfig.admin?.length);
  assert.match(shell, /portalTitle=\{topbarLabels\?\.title\}/);
});

test("direction dashboard and shell use the same visible institutional title", () => {
  const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  const shell = read("components/layout/klasse/AppShell.tsx");
  assert.match(shell, /operacoes: \{ title: "Direcção-Geral"/);
  assert.match(shell, /directorPresentation \? \{ title: directorPresentation.title/);
  assert.match(read("components/layout/escola-admin/EscolaAdminDashboardContent.tsx"), /isOperacoes \? <OperationsDashboardHeading title="Direção"/);
  assert.match(read("components/aluno/DossierHeader.tsx"), /\? "Direção"/);
});

test("Matrículas exposes each canonical workflow once, preserving aliases for active navigation", () => {
  const menu = sidebarConfig.operacoes!.find(item => item.label === "Matrículas")!;
  assert.deepEqual(menu.children?.map(item => item.label), ["Lista de matrículas", "Nova matrícula", "Rematrículas", "Janelas de rematrícula", "Pendências de reconciliação"]);
  assert.ok(menu.activePrefixes?.includes("/escola/[escolaId]/operacoes/matriculas"));
  const secretary = sidebarConfig.secretaria!.flatMap(item => [item, ...(item.children ?? [])]);
  assert.equal(secretary.filter(item => item.href.endsWith("/secretaria/matriculas")).length, 0);
});
test("first academic year hides post-rollover tools without hiding historical reconciliation or preparation", () => {
  for (const role of ["operacoes", "secretaria", "financeiro"] as const) {
    const entries = sidebarConfig[role]!.flatMap(item => [item, ...(item.children ?? [])]);
    for (const item of entries.filter(item => /pendencias-pos-virada|reclassificacao-finalistas/.test(item.href))) {
      assert.equal(isAcademicSidebarItemVisible(item, false, false), false);
      assert.equal(isAcademicSidebarItemVisible(item, false, true), true);
    }
    for (const item of entries.filter(item => /reconciliacao-historica|rematricula\/janelas/.test(item.href))) {
      assert.equal(isAcademicSidebarItemVisible(item, false, false), true);
    }
  }
  const wizard = sidebarConfig.admin!.find(item => item.whenAcademicYearRollover)!;
  assert.equal(isAcademicSidebarItemVisible(wizard, false, true), false);
  assert.equal(isAcademicSidebarItemVisible(wizard, true, false), true);
});

test("finance retains reconciliation and only intentional cross-portal access", () => {
  const entries = sidebarConfig.financeiro!.flatMap(item => [item, ...(item.children ?? [])]);
  const external = entries.filter(item => !item.href.startsWith("/escola/[escolaId]/financeiro"));
  assert.deepEqual(external.map(item => item.href), ["/escola/[escolaId]/secretaria/rematricula/reconciliacao"]);
});

test("secretaria overview links directly to the shared financial workspaces", () => {
  const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  const dashboard = src("app/secretaria/(portal-secretaria)/Dashboard.tsx");
  const overview = dashboard.slice(dashboard.indexOf('aria-labelledby="secretaria-resumo-title"'), dashboard.indexOf('aria-labelledby="secretaria-atendimento-title"'));
  const quickActions = dashboard.slice(dashboard.indexOf('aria-labelledby="secretaria-acoes-title"'), dashboard.indexOf('aria-labelledby="secretaria-gestao-title"'));
  assert.match(overview, /label="Propinas em atraso"[\s\S]*?value=\{counts\?\.propinasEmAtraso\}[\s\S]*?buildFinancialWorkspaceHref\(escolaParam, "cobrancas", "\/secretaria", counts\?\.anoLetivoId\)/);
  assert.match(overview, /label="Radar de cobranças"[\s\S]*?buildFinancialWorkspaceHref\(escolaParam, "radar", "\/secretaria", counts\?\.anoLetivoId\)/);
  assert.doesNotMatch(dashboard, /key: "pendencias"|<OperacoesPainelHub\b/);
  assert.doesNotMatch(quickActions, /label="Propinas (pendentes|em atraso)"/);
  assert.match(quickActions, /label="Pagar propina"[\s\S]*?onClick=\{\(\) => setBalcaoModal\("cobranca"\)\}/);
  const root = "app/escola/[id]/(portal)/secretaria/(portal-secretaria)/";
  assert.match(src(root + "propinas/page.tsx"), /<CarteiraCobrancasClient[\s\S]*?schoolId=\{escolaId\} readOnly=\{scope.status !== "ACTIVE"\}/);
  assert.match(src(root + "radar/page.tsx"), /<SistemaCobrancas key=\{escolaId \+ ":" \+ scope.id\}/);
  assert.match(src(root + "turmas-alunos/page.tsx"), /<TurmasAlunosPage key=\{escolaId \+ ":" \+ scope.id\}/);
  assert.match(src("lib/secretaria/require-financial-read.ts"), /requireRoleInSchool\(/);
  const radar = src("app/escola/[id]/(portal)/financeiro/radar/page.tsx");
  assert.match(radar, /disableActions=\{writeBlockedByAcademicYear\}/);
  assert.match(radar, /schoolId=\{escolaId\}/);
  assert.match(src("app/api/financeiro/radar/actions/route.ts"), /operation: "WRITE"/);
  assert.match(src("app/api/financeiro/radar/actions/route.ts"), /requireRoleInSchool\(/);
  const count = src("lib/secretaria/dashboard-tuition-count.ts");
  assert.match(count, /count: "exact", head: true/);
  assert.match(count, /\.eq\("escola_id", escolaId\)[\s\S]*?\.eq\("ano_letivo", ano\)[\s\S]*?\.eq\("status_financeiro", "atrasado"\)/);
  assert.match(src("app/api/secretaria/dashboard/summary/route.ts"), /getSecretariaOverdueCount\(supabase, escolaId, anoLetivo\)/);
});
