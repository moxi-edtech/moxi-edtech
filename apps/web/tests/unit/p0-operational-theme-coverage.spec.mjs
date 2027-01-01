import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const repoFile = (path) =>
  readFileSync(new URL("../../../../" + path, import.meta.url), "utf8");
const inventory = JSON.parse(
  repoFile("docs/product/KLASSE_THEME_P0_INVENTORY_20261122.json"),
);
const historicalFiles = inventory.files.map(({ name }) => name);
const retired = new Set([
  "apps/web/src/components/secretaria/virada-ano/CutoverResolveActions.tsx",
  "apps/web/src/components/secretaria/virada-ano/RetroactivePendingPanel.tsx",
  // KLASSE Assist final closure: the modal had no code consumer; the
  // canonical school-status surface below replaces it in place.
  "apps/web/src/app/escola/[id]/(portal)/admin/configuracoes/_components/SistemaStatusModal.tsx",
  // Dead price clients: no live consumer; the canonical pricing workspace
  // below replaces them. The old configuracoes/precos URL redirects in next.config.
  "apps/web/src/app/escola/[id]/(portal)/financeiro/configuracoes/precos/PrecosClient.tsx",
  // Dead teacher-assignment form: no mount or import consumer; assignment
  // lives in the canonical modal/picker surfaces already theme-checked.
  "apps/web/src/components/secretaria/AtribuirProfessorForm.tsx",
  // Single finance settings screen: these pages were removed and their old
  // URLs redirect in next.config to the workspace theme-checked below.
  "apps/web/src/app/escola/[id]/(portal)/admin/configuracoes/mensalidades/page.tsx",
  "apps/web/src/app/escola/[id]/(portal)/financeiro/configuracoes/precos/page.tsx",
  // Dead payment modal: no import consumer; receiving uses ModalPagamentoRapido.
  "apps/web/src/app/escola/[id]/(portal)/financeiro/turmas-alunos/ModalRegistrarPagamento.tsx",
  // Dead sales screen: no import consumer; /financeiro/vendas redirects to the portal.
  "apps/web/src/app/escola/[id]/(portal)/financeiro/vendas/VendaCaixaClient.tsx",
  // One collections screen and one tuition report: old URLs redirect in
  // next.config to Cobranças and the monthly report.
  "apps/web/src/app/escola/[id]/(portal)/financeiro/radar/page.tsx",
  "apps/web/src/app/escola/[id]/(portal)/financeiro/relatorios/fluxo-caixa/page.tsx",
  "apps/web/src/app/escola/[id]/(portal)/financeiro/relatorios/pagamentos-status/page.tsx",
  "apps/web/src/app/escola/[id]/(portal)/financeiro/relatorios/propinas/page.tsx",
  "apps/web/src/app/escola/[id]/(portal)/secretaria/(portal-secretaria)/relatorios/propinas/page.tsx",
  // Propinas por mês replaced the monthly report, its four tabs and its panels.
  "apps/web/src/components/secretaria/BoardExecutivePanel.tsx",
  "apps/web/src/components/secretaria/BoardPressurePanel.tsx",
  "apps/web/src/components/secretaria/FinanceInsightsPanel.tsx",
  "apps/web/src/components/secretaria/FinancialHealthInsightsPanel.tsx",
  "apps/web/src/components/secretaria/RelatorioMensalidadesClient.tsx",
  "apps/web/src/components/secretaria/relatorio-financeiro/FinancialDetailDrawer.tsx",
  "apps/web/src/components/secretaria/relatorio-financeiro/RecoveryCalculator.tsx",
  "apps/web/src/components/secretaria/relatorio-financeiro/RelatorioHeader.tsx",
  "apps/web/src/components/secretaria/relatorio-financeiro/TabPropinas.tsx",
  "apps/web/src/components/secretaria/relatorio-financeiro/TabResumo.tsx",
  "apps/web/src/components/secretaria/relatorio-financeiro/utils.tsx",
]);
const replacements = [
  "apps/web/src/components/financeiro/PropinasPorMes.tsx",
  "apps/web/src/components/financeiro/AcompanhamentoCobranca.tsx",
  "apps/web/src/components/financeiro/AvisarVariosModal.tsx",
  "apps/web/src/components/financeiro/DescontosAtrasosClient.tsx",
  "apps/web/src/components/super-admin/health/AcademicIntegrityPanel.tsx",
  "apps/web/src/app/escola/[id]/(portal)/admin/configuracoes/_components/SistemaStatusContent.tsx",
  "apps/web/src/app/escola/[id]/(portal)/financeiro/tabelas-mensalidade/MensalidadesPrecosWorkspace.tsx",
];
const files = [...historicalFiles.filter(path => !retired.has(path)), ...replacements];

test("retired technical controls are absent and their replacements are theme-checked", () => {
  for (const path of retired) {
    assert.ok(historicalFiles.includes(path), path);
    assert.throws(() => repoFile(path), { code: "ENOENT" });
  }
  for (const replacement of replacements) {
    assert.ok(!historicalFiles.includes(replacement), replacement);
    assert.ok(files.includes(replacement), replacement);
  }
  assert.equal(files.length, historicalFiles.length - retired.size + replacements.length);
});

// The invariant applies to standard operating chrome (surfaces, text, borders).
// Semantic status colors and deliberately dark panels are different contracts.
const fixedNeutral =
  /(?<![\w:/-])(?:(?:hover|focus|group-hover|focus-visible):)?(?:bg-(?:white(?:\/(?:[4-9]\d|100))?|(?:slate|gray|zinc)-(?:50|100|200|300)(?:\/\d+)?)|(?:text|placeholder:text)-(?:slate|gray|zinc)-(?:400|500|600|700|800|900|950)(?:\/\d+)?|(?:border|divide|ring)-(?:slate|gray|zinc)-(?:100|200|300|400)(?:\/\d+)?)(?![\w/-])/g;

test("P0 theme migration manifest contains four operational groups and no fiscal/print files", () => {
  assert.equal(historicalFiles.length, 184);
  assert.equal(new Set(historicalFiles).size, historicalFiles.length);
  assert.deepEqual(
    Object.keys(inventory.groups).sort(),
    ["app/escola", "app/secretaria", "components/escola", "components/secretaria"].sort(),
  );
  assert.deepEqual(
    Object.entries(inventory.groups)
      .map(([key, value]) => [key, value.files])
      .sort(([a], [b]) => a.localeCompare(b)),
    [
      ["app/escola", 68],
      ["app/secretaria", 30],
      ["components/escola", 19],
      ["components/secretaria", 67],
    ].sort(([a], [b]) => a.localeCompare(b)),
  );
  for (const file of historicalFiles) {
    assert.match(file, /^apps\/web\/src\/(?:app\/(?:escola|secretaria)|components\/(?:secretaria|escola))\//);
    assert.doesNotMatch(file, /\/(?:api|fiscal|_print|print|imprimir|pdf|professor|aluno)\//i);
    assert.doesNotMatch(file, /\/onboarding\.bak\//);
  }
});

test("P0 operational surfaces have no fixed neutral classes after theme conversion", () => {
  const violations = [];
  for (const file of files) {
    const source = repoFile(file);
    for (const match of source.matchAll(fixedNeutral)) {
      const lineNumber = source.slice(0, match.index).split("\n").length;
      violations.push(`${file}:${lineNumber} ${match[0]}`);
    }
  }
  assert.deepEqual(violations, [], violations.join("\n"));
});

test("P0 operational components have no leftover inline brand utility hex", () => {
  const hex = /(?:bg|text|border|ring|from|via|to|outline)-\[#(?:1F6B3B|E3B23C)\]/gi;
  const violations = [];
  for (const file of files) {
    if (hex.test(repoFile(file))) violations.push(file);
    hex.lastIndex = 0;
  }
  assert.deepEqual(violations, []);
});

test("existing theme provider and light-only portal policy remain unchanged", () => {
  assert.match(repoFile("apps/web/src/lib/theme-preference.ts"), /LIGHT_ONLY_PORTAL_PATH_PATTERN/);
  assert.match(repoFile("apps/web/src/components/providers/ThemeProvider.tsx"), /lightOnlyPortal/);
});
