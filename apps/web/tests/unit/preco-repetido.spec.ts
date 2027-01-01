import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const ler = (caminho: string) => readFileSync(new URL(`../../../../${caminho}`, import.meta.url), "utf8");

test("um preço repetido ou alterado responde 409 uma vez, sem pedir repetição à base", () => {
  const sql = ler("supabase/migrations/20280326000875_preco_repetido_sem_ciclo.sql");
  assert.ok(!sql.includes("ERRCODE='40001'"));
  assert.equal(sql.match(/ERRCODE='PT409'/g)?.length, 3);
  const rota = ler("apps/web/src/app/api/financeiro/tabelas/route.ts");
  assert.equal(rota.match(/error\?\.code==="PT409"\?409/g)?.length, 2);
});
