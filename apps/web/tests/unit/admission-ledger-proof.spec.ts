import test from "node:test";
import assert from "node:assert/strict";
import {readAdmissionLedger} from "../../src/lib/financeiro/admission-ledger-proof";
import {readFileSync} from "node:fs";
const row=(id:string,amount:number,status="settled",monthly:string|null=null)=>({id,valor_pago:amount,status,mensalidade_id:monthly,meta:{batch_idempotency_key:"checkout-1",valor_total:1000,descricao_item:monthly?"Propina":"Matrícula"}});
test("completed enrollment alone never proves payment; reject incomplete or conflicting operations",()=>{
  assert.equal(readAdmissionLedger([],true),null);
  assert.equal(readAdmissionLedger([row("a",500)],true),null);
  assert.equal(readAdmissionLedger([row("a",1000)],false),null);
  assert.equal(readAdmissionLedger([row("a",500),row("a",500)],true),null);
  assert.equal(readAdmissionLedger([row("a",500),{...row("b",500),meta:{batch_idempotency_key:"another",valor_total:1000,descricao_item:"Matrícula"}}],true),null);
  assert.equal(readAdmissionLedger([row("a",1000,"rejected")],true),null);
});
test("grouped amounts are summed from actual ledger movements, not repeated metadata totals",()=>{
  assert.deepEqual(readAdmissionLedger([row("prop",400,"settled","m"),row("fee",600)],true),{pagamento_id:"fee",payment_status:"settled"});
  assert.deepEqual(readAdmissionLedger([row("fee",1000,"pending")],true),{pagamento_id:"fee",payment_status:"pending"});
});
test("history is scoped read-only and preserves unknown historical values",()=>{
  const sql=readFileSync(new URL("../../../../supabase/migrations/20280128000500_admission_receiving_history.sql",import.meta.url),"utf8");
  assert.match(sql,/security_invoker=true/);
  assert.match(sql,/klasse_auth_session_live/);
  assert.match(sql,/user_has_role_in_school/);
  assert.match(sql,/sum\(r.valor_pago\)=max\(r.expected_total\)/);
  assert.match(sql,/NOT EXISTS\(SELECT 1 FROM admission_rows/);
  assert.match(sql,/NULL::numeric,NULL::text\[\]/);
  assert.match(sql,/GRANT SELECT ON public.vw_recebimentos_historico_unificado_v1 TO authenticated/);
});
