import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
const source=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
// PT409 = falha de negocio deterministica: 409 factual, nunca retry 40001.
test("teacher-repair trata PT409 como vinculo alterado (409)",()=>{
  const route=source("app/api/escola/[id]/admin/setup/teacher-repair/route.ts");
  assert.equal((route.match(/\["40001","PT409"\]\.includes\(error\?\.code\?\?""\)/g)??[]).length,2);
});
test("tempos-especiais aceita PT409 dos sentinelas HORARIO_ como 409",()=>{
  const route=source("app/api/escolas/[id]/horarios/tempos-especiais/route.ts");
  assert.match(route,/error\?\.code === "PT409" && \/\^HORARIO_\(\?:STALE\|RETRY\|REVISION_STALE\|COMBINED_STALE\)\\b\//);
});
