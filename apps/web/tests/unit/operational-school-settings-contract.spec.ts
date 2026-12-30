import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

const source = (path: string) => readFileSync(resolve(process.cwd(), "src", path), "utf8");

test("family lookups remain scoped and distinguish search and suggestion errors", () => {
  const route = source("app/api/escola/[id]/admin/financeiro/agregados-familiares/route.ts");
  assert.match(route, /searchBy === "encarregado" \? "encarregado_nome"/);
  assert.match(route, /\.eq\("escola_id", escolaId\)/);
  assert.match(route, /FAMILY_SUGGESTIONS_FAILED/);
  assert.match(route, /klasse_alterar_agregado_v1/);
});

test("window updates preserve false and check effective dates and versions", () => {
  const route = source("app/api/secretaria/rematricula/janelas/route.ts");
  assert.match(route, /klasse_governance_write_v1/);
  assert.match(route, /assertWindowDates\(parsed\.data\.data_inicio \?\? existingWindow\.data_inicio, parsed\.data\.data_fim \?\? existingWindow\.data_fim\)/);
  assert.match(route, /parsed\.data\.expected_updated_at \?\? existingWindow\.updated_at/);
  assert.doesNotMatch(route, /\.from\("rematricula_janelas"\)\s*\.(insert|update|delete)\(/);

});

test("intake distinguishes scheduled and partial openings", () => {
  const route = source("app/api/secretaria/operacoes-academicas/proximo-ano/route.ts");
  assert.match(route, /klasse_abrir_ingresso_proximo_ano_v1/);
  assert.doesNotMatch(route, /INTAKE_PARTIAL/);
  assert.match(route, /window_status: windowStatus/);
  assert.match(route, /ano_letivo !== Number\(activeYear\.ano\) \+ 1/);
});

test("exception approvals use the canonical transition and respect duration ceiling", () => {
  const route = source("app/api/secretaria/notas/reabertura/route.ts");
  assert.match(route, /validade: Validity\.optional\(\)/); assert.match(route, /resolveReopeningExpiry/);
  assert.match(route, /\.eq\("status", parsed\.data\.status === "EXPIRADO" \? "APROVADO" : "PENDENTE"\)/);
  const panel = source("components/escola/settings/ExcecoesPautaPanel.tsx");
  assert.match(panel, /NotasReaberturaPanel/);
  assert.doesNotMatch(panel, /\.insert\(/);
});
