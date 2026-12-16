import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { CONFIG_MODULES } from "../../src/lib/config/configModules";
import {
  CONFIG_MODULE_COVERAGE,
  CONFIG_ROUTE_COVERAGE,
  FINDING_COVERAGE,
  coverageCounts,
} from "../../src/lib/config/configurationCoverage";
import {
  financeiroPolicyChanges,
  policyNeedsConfirmation,
} from "../../src/lib/config/financeiroPolicyPreview";
import { KNOWN_SETUP_FINDING_CODES } from "../../src/lib/setupContextualResolution";

const webRoot = [process.cwd(), join(process.cwd(), "apps/web")].find((candidate) =>
  existsSync(join(candidate, "src/app/escola")),
) ?? process.cwd();
const appEscola = join(webRoot, "src/app/escola/[id]");

function configuracoesSlugs(): string[] {
  const slugs = new Set<string>();
  for (const portal of ["(portal)/admin/configuracoes", "(portal)/operacoes/configuracoes"]) {
    const dir = join(appEscola, portal);
    if (!existsSync(dir)) continue;
    if (existsSync(join(dir, "page.tsx"))) slugs.add("");
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(join(dir, entry.name, "page.tsx"))) {
        slugs.add(entry.name);
      }
    }
  }
  return [...slugs].sort();
}

test("every canonical config module is classified A/B/C/D", () => {
  const classified = new Set(CONFIG_MODULE_COVERAGE.map((item) => item.id));
  for (const configModule of CONFIG_MODULES) {
    assert.ok(classified.has(configModule.id), `módulo sem classificação: ${configModule.id}`);
  }
  assert.equal(CONFIG_MODULE_COVERAGE.length, CONFIG_MODULES.length);
});

test("every known finding code is classified, none unverified", () => {
  assert.equal(FINDING_COVERAGE.length, KNOWN_SETUP_FINDING_CODES.length);
  assert.equal(new Set(FINDING_COVERAGE.map((f) => f.code)).size, KNOWN_SETUP_FINDING_CODES.length);
  for (const finding of FINDING_COVERAGE) {
    assert.ok(["A", "B", "C", "D"].includes(finding.classe), finding.code);
  }
});

test("every configuracoes route slug is classified", () => {
  const classified = new Set([
    ...CONFIG_MODULES.map((module) => module.slug).filter(Boolean),
    ...CONFIG_ROUTE_COVERAGE.map((item) => item.rota),
  ]);
  for (const slug of configuracoesSlugs()) {
    assert.ok(classified.has(slug), `rota de configuração sem classificação: "${slug}"`);
  }
});

test("coverage counts add up without invented denominators", () => {
  const counts = coverageCounts();
  assert.equal(counts.modules.total, counts.manifestModules);
  assert.equal(counts.findings.total, counts.knownCodes);
  for (const group of [counts.modules, counts.routes, counts.findings]) {
    assert.equal(group.A + group.B + group.C + group.D, group.total);
  }
});

test("financial policy preview shows before/after and gates charge increases", () => {
  const saved = {
    multa_atraso_percent: 10,
    juros_diarios_percent: 0.5,
    bloquear_inadimplentes: false,
    desconto_familiar_2_filhos: 5,
    desconto_familiar_3_filhos: 10,
  };
  assert.deepEqual(financeiroPolicyChanges(saved, saved), []);
  const softer = financeiroPolicyChanges(saved, { ...saved, multa_atraso_percent: 5 });
  assert.equal(softer.length, 1);
  assert.equal(softer[0].before, "10%");
  assert.equal(softer[0].after, "5%");
  assert.equal(policyNeedsConfirmation(softer), false);
  const harder = financeiroPolicyChanges(saved, {
    ...saved,
    juros_diarios_percent: 1,
    desconto_familiar_2_filhos: 0,
    bloquear_inadimplentes: true,
  });
  assert.equal(harder.length, 3);
  assert.equal(policyNeedsConfirmation(harder), true);
});

test("sandbox and avancado never fabricate results or saves", () => {
  const sandbox = readFileSync(
    join(appEscola, "(portal)/admin/configuracoes/sandbox/page.tsx"),
    "utf8",
  );
  assert.ok(!sandbox.includes("students_affected: 450"));
  assert.ok(!sandbox.includes("projected_pass_rate"));
  assert.ok(!sandbox.includes("Math.random"));
  assert.ok(!sandbox.includes("setup/commit"));
  const avancado = readFileSync(
    join(appEscola, "(portal)/admin/configuracoes/avancado/page.tsx"),
    "utf8",
  );
  assert.ok(!avancado.includes("setup/commit"));
  assert.ok(!avancado.includes("Configurações avançadas atualizadas"));
});

test("orphan config stubs redirect to canonical surfaces", () => {
  const frequencia = readFileSync(
    join(appEscola, "(portal)/admin/configuracoes/avaliacao-frequencia/page.tsx"),
    "utf8",
  );
  assert.ok(frequencia.includes("/admin/configuracoes/avaliacao"));
  const seguranca = readFileSync(
    join(appEscola, "(portal)/admin/configuracoes/seguranca/page.tsx"),
    "utf8",
  );
  assert.ok(seguranca.includes("/admin/configuracoes/avancado"));
});
