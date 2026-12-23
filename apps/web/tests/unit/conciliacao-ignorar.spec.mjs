import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8");

test("ignorar exige cargo, escola e estado de partida", () => {
  const route = src("app/api/financeiro/conciliacao/ignorar/route.ts");
  assert.ok(route.indexOf("if (roleError) return roleError") < route.indexOf(".update("));
  assert.match(route, /\.eq\('escola_id', escolaId\)\s+\.eq\('status', de\)/);
  assert.doesNotMatch(route, /service_role|ServerRole/);
});

test("o ecrã grava o Ignorar e não mostra botões por fazer", () => {
  const page = src("app/escola/[id]/(portal)/financeiro/conciliacao/page.tsx");
  assert.match(page, /\/api\/financeiro\/conciliacao\/ignorar/);
  assert.doesNotMatch(page, /em preparação/);
});
