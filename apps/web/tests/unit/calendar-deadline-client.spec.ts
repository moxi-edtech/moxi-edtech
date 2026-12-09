import assert from "node:assert/strict";
import test from "node:test";
import { CalendarDeadlineConflict,fromLuandaDeadline,saveCalendarDeadlines,toLuandaDeadline } from "../../src/lib/academico/calendar-deadline-client";

test("deadline transport preserves microsecond version and exact offering scope",async t=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
  let sent:any;
  globalThis.fetch=(async(_url:RequestInfo|URL,init?:RequestInit)=>{sent=JSON.parse(String(init?.body));return new Response(JSON.stringify({ok:true}));}) as typeof fetch;
  const row={id:"period",ano_letivo_id:"year",offering_id:"offer",tipo:"TRIMESTRE",numero:1,data_inicio:"2025-09-01",data_fim:"2025-12-20",peso:100,expected_updated_at:"2025-12-01T10:00:00.123456+00:00",trava_notas_em:"2025-12-25T00:00:00Z"};
  await saveCalendarDeadlines("school",{id:"year",data_inicio:"2025-09-01",data_fim:"2026-08-31"},[row],"Ajuste aprovado");
  assert.deepEqual(sent.periodos,[row]);
  assert.equal(sent.motivo,"Ajuste aprovado");
});
test("HTTP 409 is explicit and never retried automatically",async t=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
  let calls=0;
  globalThis.fetch=(async()=>{calls++;return new Response(JSON.stringify({ok:false,code:"ACADEMIC_DEADLINE_CONFLICT",error:"Actualize."}),{status:409});}) as typeof fetch;
  await assert.rejects(saveCalendarDeadlines("school",{id:"year",data_inicio:"2025-09-01",data_fim:"2026-08-31"},[{id:"p",ano_letivo_id:"year",offering_id:null,tipo:"TRIMESTRE",numero:1,data_inicio:"2025-09-01",data_fim:"2025-12-20",peso:null,expected_updated_at:null,trava_notas_em:null}],"Ajuste aprovado"),CalendarDeadlineConflict);
  assert.equal(calls,1);
});
test("Luanda deadline conversion preserves local date across UTC midnight",()=>{
  assert.equal(fromLuandaDeadline("2026-12-21T00:30"),"2026-12-20T23:30:00.000Z");
  assert.equal(toLuandaDeadline("2026-12-20T23:30:00Z"),"2026-12-21T00:30");
});
