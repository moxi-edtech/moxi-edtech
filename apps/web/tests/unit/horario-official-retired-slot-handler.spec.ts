import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
const source=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
// HORARIO_OFFICIAL_RETIRED_SLOT usa PT409: tem de ser tratado antes da regra
// geral de PT409 (#838), senao recebe a mensagem de revisao desactualizada.
test("slots: tempo oficial desactivado tem mensagem propria antes do PT409 geral",()=>{
  const route=source("app/api/escolas/[id]/horarios/slots/route.ts");
  const own=route.indexOf("/HORARIO_OFFICIAL_RETIRED_SLOT/");
  const generic=route.indexOf("error.code === 'PT409' ||");
  assert.ok(own>0&&generic>0&&own<generic);
});
test("quadro: tempo oficial desactivado classificado como CURRICULUM_OR_SLOT",()=>{
  const route=source("app/api/escolas/[id]/horarios/quadro/route.ts");
  assert.match(route,/OFFICIAL_RETIRED_SLOT\)\\b\/\.test\(message\)/);
  assert.doesNotMatch(route.match(/const stale=.*$/m)?.[0]??"",/OFFICIAL_RETIRED_SLOT/);
});
