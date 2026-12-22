import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
const source=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
// PT409 = falha de negocio deterministica (slot aposentado/stale): os
// handlers tratam como 409 factual, nunca como retry 40001.
test("quadro CAS classifica PT409 stale como STALE_REVISION",()=>{
  const route=source("app/api/escolas/[id]/horarios/quadro/route.ts");
  assert.match(route,/error\?\.code==='PT409'&&\/\^HORARIO_\(\?:STALE\|REVISION_STALE\|SYNC_SLOT_REMOVED\)/);
  assert.match(route,/\['PT409','40001','23514','23505'\]/);
});
test("atribuir professor da mensagem factual para slot aposentado",()=>{
  const handler=source("lib/professores/atribuir-professor.server.ts");
  assert.match(handler,/HORARIO_REVISION_STALE\|HORARIO_SYNC_SLOT_REMOVED/);
  assert.match(handler,/Os tempos do horário mudaram\. Actualize o quadro e tente novamente\. Nenhuma atribuição foi alterada\./);
  assert.match(handler,/rpcErr\.code==='40001' \|\| rpcErr\.code==='PT409'/);
});
test("propostas e slots aceitam PT409 como 409",()=>{
  assert.match(source("app/api/professor/turmas/[id]/horario/propostas/route.ts"),/error\.code==="PT409"/);
  assert.match(source("app/api/escolas/[id]/horarios/slots/route.ts"),/error\.code === 'PT409'.*HORARIO_REVISION_STALE/s);
});
