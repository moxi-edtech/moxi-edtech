import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (path: string) => readFileSync("src/" + path, "utf8");
const wizard = () => read("components/escola/onboarding/AcademicSetupWizard.tsx");
const financial = () => read("components/escola/onboarding/AcademicStepFinancial.tsx");

test("onboarding due day has no silent default and requires an explicit mode", () => {
  assert.doesNotMatch(wizard(), /useState<number>\(5\)/);
  assert.match(wizard(), /useState<number \| null>\(null\)/);
  assert.match(wizard(), /useState<"common" \| "specific" \| null>\(null\)/);
  assert.match(wizard(), /Escolha vencimento comum ou vencimento próprio/);
  assert.match(financial(), /Seleccione o dia/);
  assert.match(financial(), /Array\.from\(\{ length: 28 \}/);
  assert.doesNotMatch(financial(), /\[5, 10, 15, 20, 25, 28\]/);
  assert.match(financial(), /name="onboarding-due-mode"/);
  assert.match(financial(), /Vencimento comum/);
  assert.match(financial(), /Vencimento próprio por classe ou curso/);
});

test("onboarding never promises automatic invoice generation", () => {
  assert.doesNotMatch(financial(), /geradas automaticamente/);
  assert.doesNotMatch(financial(), /cobrança automática/);
  assert.match(financial(), /quando as mensalidades forem geradas no Financeiro/);
});

test("common due policy is only activated after finalize, with CAS snapshot", () => {
  const source = wizard();
  assert.match(source, /collection_policy: true/);
  assert.match(source, /expected_rules: rows\.map/);
  assert.match(source, /fetchCompleteFinanceiroPriceRows/);
  assert.match(source, /result\?\.common_day !== diaVencimento/);
  assert.match(source, /Preços guardados; vencimento comum por activar/);
  assert.match(source, /Tentar novamente/);
  const generate = source.slice(source.indexOf("const handleGenerateTurmas"));
  const finalizeAt = generate.indexOf("onboarding/core/finalize");
  const policyAt = generate.indexOf("await applyCommonDuePolicy()");
  assert.ok(finalizeAt > -1 && policyAt > finalizeAt);
});

test("dead price clients are absent and the old route stays a redirect", () => {
  for (const path of [
    "src/components/financeiro/TabelasMensalidadeClient.tsx",
    "src/app/escola/[id]/(portal)/financeiro/configuracoes/precos/PrecosClient.tsx",
    "src/app/escola/[id]/(portal)/financeiro/configuracoes/precos/usePrecosLogic.ts",
  ]) {
    assert.equal(existsSync(path), false, path);
  }
  const route = read(
    "app/escola/[id]/(portal)/financeiro/configuracoes/precos/page.tsx",
  );
  assert.match(route, /redirect\(/);
  assert.match(route, /financeiro\/tabelas-mensalidade/);
  assert.doesNotMatch(route, /(?<!Propinas)PrecosClient|usePrecosLogic/);
});
