import test from "node:test";
import assert from "node:assert/strict";
import { receivingPeriodBounds,proofTimestamp,proofState,nextReceiving } from "../../src/lib/financeiro/receiving-history";
const midnight=new Date("2026-12-03T23:15:00Z");
test("Angola day boundary",()=>assert.deepEqual(receivingPeriodBounds({period:"today"},midnight),{from:"2026-12-03T23:00:00.000Z",toExclusive:"2026-12-04T23:00:00.000Z"}));
test("seven calendar days",()=>assert.deepEqual(receivingPeriodBounds({period:"week"},midnight),{from:"2026-11-27T23:00:00.000Z",toExclusive:"2026-12-04T23:00:00.000Z"}));
test("month with year rollover",()=>assert.deepEqual(receivingPeriodBounds({period:"month"},midnight),{from:"2026-11-30T23:00:00.000Z",toExclusive:"2026-12-31T23:00:00.000Z"}));
test("custom leap date and invalid interval",()=>{
 assert.deepEqual(receivingPeriodBounds({period:"custom",from:"2028-02-29",to:"2028-02-29"}),{from:"2028-02-28T23:00:00.000Z",toExclusive:"2028-02-29T23:00:00.000Z"});
 assert.throws(()=>receivingPeriodBounds({period:"custom",from:"2027-02-29",to:"2027-03-01"}));
 assert.throws(()=>receivingPeriodBounds({period:"custom",from:"2028-03-01",to:"2028-02-29"}));
 assert.equal(receivingPeriodBounds({period:"all"}),null);
});
test("proof timestamps distinguish submission and modification",()=>{
 const at="2026-12-03T22:00:00Z",retry="2026-12-04T00:00:00Z";
 assert.equal(proofTimestamp({submitted_at:at,updated_at:retry}),at);
 assert.equal(proofTimestamp({submitted_at:at,comprovativo:{resubmitted_at:retry}}),retry);
 assert.equal(proofTimestamp({updated_at:retry}),null);
 assert.equal(proofTimestamp({submitted_at:"2026-12-03"}),null);
});
test("status reflects recorded decision",()=>{
 assert.equal(proofState("pending"),"Em verificação");assert.equal(proofState("settled"),"Pagamento confirmado");
 assert.equal(proofState("rejected"),"Comprovativo rejeitado");assert.equal(proofState("weird"),"Estado por confirmar");
});
test("next receiving must be submitted and same school, not already processed or rematricula",()=>{
 const row={escola_id:"a",pagamento_id:"done",tipo_entidade:"mensalidade",comprovante_url:"private",estado_operacional:"comprovativo_enviado"};
 const next={...row,pagamento_id:"next"};
 assert.equal(nextReceiving([row,{...row,pagamento_id:"other",escola_id:"b"},{...row,pagamento_id:"remat",servico_codigo:"SERV_REMATRICULA"},{...row,pagamento_id:"free",comprovante_url:null},{...row,pagamento_id:"stale",estado_operacional:"sem_comprovativo"},next],"a","done"),next);
 assert.equal(nextReceiving([row],"a","done"),null);
});
