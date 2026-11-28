import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
const src = new URL("../../src/", import.meta.url);
const read = path => readFileSync(new URL(path, src), "utf8");
test("Super Admin owns one shared inset and has no legacy MoxiNexa theme tokens or invalid dark opacity", () => {
  for (const folder of ["app/super-admin", "components/super-admin"]) {
    const paths = readdirSync(new URL(folder + "/", src), { recursive: true }).filter(path => path.endsWith(".tsx"));
    assert.ok(paths.length > 0);
    for (const path of paths) {
      const source = read(folder + "/" + path);
      assert.doesNotMatch(source, /(?:bg|text|border|ring)-moxinexa-(?:dark|light|gray|teal)/, path);
      assert.doesNotMatch(source, /dark:[^\s"'\x60]+\/(?:300|600)\b/, path);
    }
  }
  assert.match(read("app/super-admin/layout.tsx"), /PORTAL_PAGE_INSET/);
});
test("dashboard metrics and analysis use the same modal workspace", () => {
  const host = read("components/super-admin/CommandCenterWorkspace.tsx");
  const details = read("components/super-admin/CommandCenterDetails.tsx");
  assert.doesNotMatch(details, /<details\b/);
  assert.match(details, /<AcaoRapidaCard/);
  assert.match(host, /<CommandCenterDetails onOpen=\{open\}/);
  assert.match(host, /<OperationalMetricCard/);
  assert.match(host, /metrics\.students/);
  assert.match(host, /case "\/super-admin\/analise\/rede": return schools/);
  assert.match(host, /case "\/super-admin\/analise\/pagamentos": return finance/);
  assert.match(read("app/super-admin/page.tsx"), /from\("profiles"\)\.select\("user_id"/);
});
test("marketing, partners and plan confirmations use shared inline substeps", () => {
  const step = read("components/super-admin/WorkspaceStep.tsx");
  assert.match(step, /<ModalShell open/);
  assert.match(step, /return <section aria-label=\{title\}/);
  for (const path of ["app/super-admin/marketing/page.tsx", "app/super-admin/parceiros/page.tsx", "components/super-admin/planos/PlanosComerciaisClient.tsx"]) {
    const source = read(path);
    assert.match(source, /<WorkspaceStep/);
    assert.match(source, /useWorkspaceGuard\(/);
    assert.doesNotMatch(source, /className="fixed inset-0 bg-black\/50/);
  }
});

test("front-end prioritizes global activity and exposes product usage without invented analytics", () => {
  const host = read("components/super-admin/CommandCenterWorkspace.tsx");
  const details = read("components/super-admin/CommandCenterDetails.tsx");
  const usage = read("components/super-admin/OperationalReport.tsx");
  const navigation = read("components/super-admin/workspace-navigation.tsx");
  assert.ok(host.indexOf('label="Utilizadores activos · 5 min"') < host.indexOf('label: "Escolas activas"'));
  assert.ok(host.includes('label="Falhas na fila de processamento"'));
  assert.ok(host.indexOf('label="Falhas na fila de processamento"') < host.indexOf('label: "Escolas activas"'));
  assert.match(host, /case "\/super-admin\/analise\/utilizacao": return <Report section="usage"/);
  assert.match(navigation, /"\/super-admin\/analise\/utilizacao": "Utilização do produto"/);
  assert.doesNotMatch(details, /Dados ainda indisponíveis/);
  assert.match(details, /dialogOpen=\{currentPath === href\}/);
  assert.match(usage, /Indicador indisponível/);
  assert.match(usage, /Páginas mais visitadas por portal/);
  assert.match(usage, /Atendimentos concluídos/);
  assert.match(usage, /Atendimentos cancelados/);
  assert.doesNotMatch(usage, /\.rpc\s*\(|Math\.random|setInterval|AuditPageView/);
  const quickActions = host.slice(host.indexOf("  const actions = ["), host.indexOf("  return <SuperAdminWorkspaceContext"));
  assert.doesNotMatch(quickActions, /label: "(Gerir escolas|Utilizadores|Saúde e alertas)"/);
});

test("dashboard samples the request clock after authenticated loading and renders from that snapshot", () => {
  const page = read("app/super-admin/page.tsx");
  const start = page.indexOf("async function loadDashboardSnapshot()");
  const end = page.indexOf("export default async function SuperAdminDashboard()");
  assert.ok(start >= 0 && end > start);
  const loader = page.slice(start, end);
  const render = page.slice(end);
  assert.match(loader, /if \(profileError \|\| !isSuperAdminRole\(profile\?\.role\)\) notFound\(\);[\s\S]*Promise\.allSettled/);
  assert.match(loader, /return \{ results, now: Date\.now\(\) \}/);
  assert.doesNotMatch(render, /Date\.now\(\)|new Date\(\)/);
  assert.match(render, /const \{ results, now \} = await loadDashboardSnapshot\(\)/);
  assert.match(render, /now - access > 5 \* 86400000/);
  assert.match(render, /calcularSaudeEscola\(\{ \.\.\.s, turmas_total: s\.turmas \}, now\)/);
  assert.match(render, /format\(new Date\(now\)\)/);
  const health = read("lib/super-admin/escola-saude-utils.ts").split("export function gerarAlertasEscola")[0];
  assert.match(health, /now: number = Date\.now\(\)/);
  assert.match(health, /\(now - new Date\(escola\.ultimo_acesso\)\.getTime\(\)\)/);
});

test("Super Admin keeps actionable feedback rather than permanent compliance copy", () => {
  const profile = read("components/super-admin/SchoolOperatingProfileSettings.tsx");
  const usage = read("components/super-admin/OperationalReport.tsx");
  const host = read("components/super-admin/CommandCenterWorkspace.tsx");
  const tools = read("components/super-admin/QuickActionsSection.tsx");
  assert.doesNotMatch(profile, /Área exclusiva do Super Admin|ficam auditadas|Perfil atualizado e auditado/);
  assert.match(profile, /role=\{message.kind === "error" \? "alert" : "status"\}/);
  assert.match(profile, /reason\.trim\(\)\.length < 3/);
  assert.match(profile, /!confirm/);
  assert.doesNotMatch(usage, /Aguardam uma fonte de métricas validada/);
  assert.match(usage, /Indicador indisponível/);
  assert.doesNotMatch(tools, /acesso institucional rastreável|mensalidades com auditoria/);
  assert.match(tools, /audit_tag: action.audit_tag/);
  assert.match(host, /Existem alterações não guardadas/);
  assert.match(read("components/super-admin/OutboxFailuresWorkspace.tsx"), /Não inclui todas as falhas da API/);
});

test("command center dynamic imports use compiler-visible literal options", () => {
  const host = read("components/super-admin/CommandCenterWorkspace.tsx");
  const imports = host.split("\n").filter(line => /^const \w+ = dynamic\(/.test(line));
  assert.ok(imports.length >= 26);
  for (const line of imports) assert.match(line, /,\s*\{ ssr: false, loading: Loading \}\);$/);
});
