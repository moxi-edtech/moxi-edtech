import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { roleMatchesAllowedRoles } from "../../src/lib/permissions";
import { K12_OPERACOES_ROLE_GROUP } from "../../src/lib/roles";
import { isOperationsPortalPath, sidebarConfig } from "../../src/lib/sidebarNav";
import { toContextualPortalPath, buildFinancialWorkspaceHref } from "../../src/lib/navigation";

test("matriz de acesso de Operações preserva o grupo autorizado", () => {
  for (const role of [
    "admin",
    "admin_escola",
    "staff_admin",
    "admin_financeiro",
    "financeiro",
    "secretaria",
    "secretaria_financeiro",
    "admin_secretaria",
  ]) {
    assert.equal(
      roleMatchesAllowedRoles(role, K12_OPERACOES_ROLE_GROUP, "k12"),
      true,
      `${role} deve manter acesso a Operações conforme a matriz de permissões actual`
    );
  }

  for (const role of [
    "professor",
    "aluno",
    "formacao_admin",
    "formacao_secretaria",
    "formacao_financeiro",
  ]) {
    assert.equal(
      roleMatchesAllowedRoles(role, K12_OPERACOES_ROLE_GROUP, "k12"),
      false,
      `${role} não deve ganhar acesso ao superportal`
    );
  }
});

test("sidebar de Operações simplifica o Financeiro sem expor rotas legadas", () => {
  const finance = sidebarConfig.operacoes?.find(
    (item) => item.href === "/escola/[escolaId]/operacoes/financeiro"
  );
  assert.ok(finance, "grupo Financeiro deve existir em Operações");

  assert.deepEqual(finance.children, [
    { href: "/escola/[escolaId]/operacoes/financeiro", label: "Visão geral" },
    { href: "/escola/[escolaId]/operacoes/radar", label: "Radar de inadimplência" },
    { href: "/escola/[escolaId]/operacoes/financeiro/recebimentos", label: "Recebimentos" },
    { href: "/escola/[escolaId]/operacoes/financeiro/conciliacao", label: "Conciliação bancária" },
    { href: "/escola/[escolaId]/operacoes/financeiro/cobrancas", label: "Cobranças" },
    { href: "/escola/[escolaId]/operacoes/financeiro/tabelas-mensalidade", label: "Taxas e propinas" },
    { href: "/escola/[escolaId]/operacoes/financeiro/fiscal", label: "Fiscal" },
    { href: "/escola/[escolaId]/operacoes/financeiro/relatorios", label: "Relatórios" },
  ]);
  assert.equal(
    finance.children?.some((child) => /boleto/i.test(child.label)),
    false,
    "a navegação angolana não deve usar o termo boleto"
  );

  const admissions = sidebarConfig.operacoes?.find(
    (item) => item.href === "/escola/[escolaId]/operacoes/admissoes"
  );
  assert.equal(
    admissions?.children?.some(
      (child) =>
        child.href === "/escola/[escolaId]/operacoes/financeiro/candidaturas" &&
        child.label === "Candidaturas com pagamento"
    ),
    false,
    "candidaturas com validação financeira usam a fila de Recebimentos"
  );
});

test("links financeiros permanecem no namespace Operações", () => {
  const pathname = "/escola/demo/operacoes/financeiro/pagamentos";

  assert.equal(
    toContextualPortalPath("/financeiro/conciliacao", pathname),
    "/operacoes/financeiro/conciliacao"
  );
  assert.equal(
    toContextualPortalPath(
      "/financeiro/relatorios/detalhados?periodo=mensal",
      pathname
    ),
    "/operacoes/financeiro/relatorios/detalhados?periodo=mensal"
  );
});

test("rewrites preservam a home e todos os subpaths financeiros", () => {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const source = readFileSync(resolve(testDir, "../../next.config.ts"), "utf8");

  assert.match(
    source,
    /source: "\/escola\/:id\/operacoes\/financeiro"[\s\S]*destination: "\/escola\/:id\/financeiro"/
  );
  assert.match(
    source,
    /source: "\/escola\/:id\/operacoes\/financeiro\/:path\*"[\s\S]*destination: "\/escola\/:id\/financeiro\/:path\*"/
  );
});

test("middleware classifica Operações como contexto K12", () => {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const source = readFileSync(resolve(testDir, "../../src/middleware.ts"), "utf8");
  const functionStart = source.indexOf("function pathRequiresK12Model");
  const functionEnd = source.indexOf("function pathRequiresFormacaoModel", functionStart);
  const functionSource = source.slice(functionStart, functionEnd);

  assert.notEqual(functionStart, -1);
  assert.match(functionSource, /pathname\.startsWith\('\/operacoes'\)/);
});

test("Admin pedagógico tem dashboard próprio; aliases operacionais preservados", () => {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const source = readFileSync(resolve(testDir, "../../next.config.ts"), "utf8");

  assert.match(
    source,
    /source: "\/escola\/:id\/admin"[\s\S]*destination: "\/escola\/:id\/admin\/dashboard"/
  );
  assert.doesNotMatch(source, /source: "\/escola\/:id\/secretaria"[\s\S]*destination: "\/escola\/:id\/operacoes/);
  assert.doesNotMatch(source, /permanent: true/);
});

test("Reconciliação Histórica permanece acessível nos grupos académicos dos três sidebars", () => {
  const contracts = {
    operacoes: { group: "/escola/[escolaId]/operacoes/academico", label: "Operações Académicas", section: "Académico", childLabel: "Reconciliação Histórica" },
    admin: { group: "/escola/[escolaId]/admin/operacoes-academicas", label: "Académico", section: "Académico", childLabel: "Reconciliação histórica" },
    secretaria: { group: "/escola/[escolaId]/secretaria/operacoes-academicas", label: "Operações Acadêmicas", section: "Académico", childLabel: "Reconciliação Histórica" },
  } as const;
  for (const [role, contract] of Object.entries(contracts)) {
    const menu = sidebarConfig[role as keyof typeof contracts] ?? [];
    const groups = menu.filter(entry => entry.href === contract.group);
    assert.equal(groups.length, 1, `grupo académico único no sidebar ${role}`);
    const item = groups[0]!;
    assert.equal(item.label, contract.label);
    assert.equal(item.section, contract.section);
    assert.equal(Boolean(item.whenAcademicYearRollover), false);
    const expectedHref = contract.group + "/reconciliacao-historica";
    const children = item.children?.filter(entry => entry.href === expectedHref) ?? [];
    assert.equal(children.length, 1, `subitem único no grupo académico ${role}`);
    assert.equal(children[0]?.label, contract.childLabel);
    assert.equal(Boolean(children[0]?.whenAcademicYearRollover), false);
    assert.equal(menu.flatMap(entry => [entry, ...(entry.children ?? [])])
      .filter(entry => entry.href.endsWith("/reconciliacao-historica")).length, 1);
  }

  for (const role of ["admin", "admin_escola", "staff_admin", "admin_financeiro", "secretaria", "admin_secretaria", "secretaria_financeiro"]) {
    assert.equal(roleMatchesAllowedRoles(role, K12_OPERACOES_ROLE_GROUP, "k12"), true, role);
  }
  for (const role of ["professor", "aluno"] as const) {
    assert.equal(roleMatchesAllowedRoles(role, K12_OPERACOES_ROLE_GROUP, "k12"), false);
    assert.equal((sidebarConfig[role] ?? []).flatMap(entry => [entry, ...(entry.children ?? [])])
      .some(entry => entry.href.endsWith("/reconciliacao-historica")), false);
  }
});

test("Reconciliação Histórica preserva a autorização de leitura e a escrita por vínculo exacto", () => {
  const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  const route = src("app/api/secretaria/operacoes-academicas/reconciliacao-historica/route.ts");
  const layout = src("app/escola/[id]/(portal)/operacoes/layout.tsx");
  const roles = src("lib/academico/authorize-balcao-academic-write.ts");
  assert.match(layout, /roleMatchesAllowedRoles\(papel, K12_OPERACOES_ROLE_GROUP, "k12"\)/);
  assert.match(layout, /if \(!hasOperacoesAccess\) \{\s*console\.warn\("OPERACOES_ENTRY_ROLE_DENIED"\);\s*notFound\(\);\s*\}/);
  assert.match(route, /resolveEscolaIdForUser\(supabase, user.id, requestedEscola\)/);
  assert.match(route, /const ReadRoles = \[\.\.\.BALCAO_HISTORIC_OPERATOR_ROLES, "secretaria_financeiro"\]/);
  assert.match(route, /requireRoleInSchool\(\{ supabase, escolaId, roles: \[\.\.\.ReadRoles\] \}\)/);
  assert.match(route, /requireRoleInSchool\(\{ supabase, escolaId, roles: \[\.\.\.WriteRoles\] \}\)/);
  assert.match(route, /\.select\("papel"\)\.eq\("escola_id", escolaId\)\.eq\("user_id", user.id\)/);
  assert.match(route, /if \(!\(await canWriteHistoricalDecision\(supabase, escolaId\)\)\)/);
  const exact = roles.match(/export const BALCAO_HISTORIC_OPERATOR_ROLES = \[([\s\S]*?)\] as const/)?.[1];
  assert.ok(exact);
  assert.deepEqual([...exact.matchAll(/"([^"]+)"/g)].map(match => match[1]).sort(),
    ["secretaria", "admin", "admin_escola", "staff_admin", "diretor", "admin_financeiro", "admin_secretaria", "admin_secretario"].sort());
});

test("rotas da Secretaria não assumem indevidamente o sidebar de Operações", () => {
  assert.equal(isOperationsPortalPath("/escola/demo/operacoes/academico/reconciliacao-historica"), true);
  assert.equal(isOperationsPortalPath("/operacoes/dashboard"), true);
  assert.equal(isOperationsPortalPath("/escola/demo/secretaria/operacoes-academicas"), false);
  assert.equal(isOperationsPortalPath("/escola/demo/secretaria/operacoes-academicas/reconciliacao-historica"), false);
  assert.equal(isOperationsPortalPath("/escola/demo/admin/operacoes-academicas"), false);
  assert.equal(isOperationsPortalPath("/escola/demo/operacoes-malformadas"), false);
  const shell = readFileSync(new URL("../../src/components/layout/klasse/AppShell.tsx", import.meta.url), "utf8");
  assert.match(shell, /resolvePortalNavigationRole\(safePathname, inferredRole, directionScope, presentationActor\)/);
  assert.doesNotMatch(shell, /safePathname\.includes\("\/operacoes"\)/);
});

test("rotas nos sidebars reutilizam a página canónica e o admin conserva redirect compatível", () => {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const src = (path: string) => readFileSync(resolve(testDir, "../../src/" + path), "utf8");
  const sourceAlias = '@/app/secretaria/(portal-secretaria)/operacoes-academicas/reconciliacao-historica/page';
  for (const route of [
    "app/escola/[id]/(portal)/operacoes/academico/reconciliacao-historica/page.tsx",
    "app/escola/[id]/(portal)/secretaria/(portal-secretaria)/operacoes-academicas/reconciliacao-historica/page.tsx",
  ]) {
    assert.ok(src(route).includes(sourceAlias));
  }
  const config = readFileSync(resolve(testDir, "../../next.config.ts"), "utf8");
  assert.match(config, /source: "\/escola\/:id\/admin\/operacoes-academicas\/:path\*"/);
  assert.match(config, /destination: "\/escola\/:id\/operacoes\/academico\/:path\*"/);
});

test("overdue card and radar tabs use canonical school workspaces with the same academic year", () => {
  const school = "complexo-escolar-privado-advetista-de-curtume";
  const year = "a76b3468-0a31-484b-b9bf-4969b6fc39fe";
  const base = "/escola/" + school;
  const query = "?ano_letivo_id=" + year;
  assert.equal(buildFinancialWorkspaceHref(school, "cobrancas", base + "/operacoes/dashboard", year), base + "/operacoes/financeiro/cobrancas" + query);
  assert.equal(buildFinancialWorkspaceHref(school, "turmas-alunos", base + "/operacoes/radar", year), base + "/operacoes/turmas-alunos" + query);
  assert.equal(buildFinancialWorkspaceHref(school, "radar", base + "/operacoes/turmas-alunos", year), base + "/operacoes/radar" + query);
  assert.equal(buildFinancialWorkspaceHref(school, "turmas-alunos", base + "/financeiro/radar", year), base + "/financeiro/turmas-alunos" + query);
  assert.equal(buildFinancialWorkspaceHref(school, "radar", base + "/financeiro/turmas-alunos", null), base + "/financeiro/radar");
  const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  const radar = src("app/escola/[id]/(portal)/financeiro/radar/page.tsx");
  const turmas = src("app/escola/[id]/(portal)/financeiro/turmas-alunos/page.tsx");
  const kpi = src("components/layout/escola-admin/KpiSection.tsx");
  const data = src("components/layout/escola-admin/EscolaAdminDashboardData.tsx");
  const dashboard = src("components/layout/escola-admin/EscolaAdminDashboardContent.tsx");
  assert.match(radar, /buildFinancialWorkspaceHref\(escolaId, "turmas-alunos", pathname, academicYearId\)/);
  assert.doesNotMatch(radar, /new URL\("\.\.\/turmas-alunos"/);
  assert.match(turmas, /buildFinancialWorkspaceHref\(escolaParam, 'radar', pathname, anoLetivoId\)/);
  assert.match(kpi, /buildFinancialWorkspaceHref\(escolaParam, "cobrancas", "\/operacoes\/dashboard", academicYearId\)/);
  assert.match(kpi, /label: "Propinas em atraso"[\s\S]*?href: overdueHref/);
  assert.match(data, /academicYearId=\{activeYear\?\.id \?\? null\}/);
  assert.match(dashboard, /academicYearId=\{academicYearId\}/);
  assert.match(src("app/escola/[id]/(portal)/operacoes/turmas-alunos/page.tsx"), /financeiro\/turmas-alunos\/page/);
  assert.match(src("app/escola/[id]/(portal)/operacoes/radar/page.tsx"), /financeiro\/radar\/page/);
  const context = src("lib/academic-year/navigation.ts");
  assert.match(context, /"\/operacoes\/radar"/);
  assert.match(context, /"\/operacoes\/turmas-alunos"/);
});

test("Acessos ao Portal is a single entry pointing to the complete student access workspace", () => {
  const entries = sidebarConfig.operacoes?.filter((item) => item.label === "Acessos ao Portal") ?? [];
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.href, "/escola/[escolaId]/operacoes/acesso-alunos");
  assert.equal(entries[0]?.children, undefined);
  assert.deepEqual(entries[0]?.activePrefixes, ["/escola/[escolaId]/operacoes/acessos"]);
  const source = readFileSync(new URL("../../src/app/secretaria/(portal-secretaria)/acesso-alunos/page.tsx", import.meta.url), "utf8");
  assert.match(source, /<MetricasAcessoAlunos/);
  assert.match(source, /<AcessoPortalManager/);
  assert.match(source, /initialAlunoId=\{params.alunoId \?\? null\}/);
});

test("Comunicações tem entrada unificada e alias SMS no contexto Operações", () => {
  const group=sidebarConfig.operacoes?.find(item=>item.label==="Comunicações");
  assert.equal(group?.href,"/escola/[escolaId]/operacoes/comunicacao");
  assert.ok(group?.children?.some(item=>item.href==="/escola/[escolaId]/operacoes/comunicacao/whatsapp"));
  assert.equal(toContextualPortalPath("/admin/comunicacao/sms","/escola/demo/operacoes/comunicacao"),"/operacoes/comunicacao/sms");
  const testDir=dirname(fileURLToPath(import.meta.url));
  const root="../../src/app/escola/[id]/(portal)/";
  assert.match(readFileSync(resolve(testDir,root+"operacoes/comunicacao/sms/page.tsx"),"utf8"),/admin\/comunicacao\/sms\/page/);
  assert.match(readFileSync(resolve(testDir,root+"operacoes/comunicacao/page.tsx"),"utf8"),/admin\/comunicacao\/page/);
});

 test("financial portfolio and shared links retain the current portal and academic year",()=>{
 const src=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
 const portfolio=src("app/escola/[id]/(portal)/financeiro/cobrancas/CarteiraCobrancasClient.tsx");
 assert.match(portfolio,/router\.push\(buildFinancialWorkspaceHref\(escolaId, path, pathname, anoLetivoId\)\)/);
 const links=src("components/layout/FinancialPortalLink.tsx");
 assert.match(links,/targetSchool !== school/);
 assert.match(links,/buildContextualPortalHref\(school, path!, pathname\)/);
 assert.match(links,/params\.set\("ano_letivo_id", year\)/);
 assert.match(src("app/escola/[id]/(portal)/financeiro/recebimentos/page.tsx"),/FinancialPortalLink as Link/);
 const student=src("app/escola/[id]/(portal)/financeiro/turmas-alunos/page.tsx");
 assert.match(student,/void openExtrato\(aluno\)/);
 assert.doesNotMatch(student,/contextualPortalHref\(`\/secretaria\/alunos\//);
 const finance=sidebarConfig.financeiro!.flatMap(x=>[x,...(x.children??[])]);
 assert.deepEqual(finance.filter(item=>!item.href.startsWith("/escola/[escolaId]/financeiro")).map(item=>item.href),["/escola/[escolaId]/secretaria/rematricula/reconciliacao"]);
 });
