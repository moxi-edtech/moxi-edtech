import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { parseOperationalReceiptResult } from "../../src/lib/financeiro/operational-receipt-result";

const docId="00000000-0000-4000-8000-000000000042";
test("only the persisted canonical contract returns a printable receipt", () => {
  const result=parseOperationalReceiptResult({ok:true,doc_id:docId,snapshot_complete:true,public_id:"p",emitido_em:"2026-12-31"});
  assert.deepEqual(result,{ok:true,doc_id:docId,public_id:"p",emitido_em:"2026-12-31",print_url:`/secretaria/documentos/${docId}/recibo/print`});
});
test("old SQL, incomplete historical receipt and untrusted id fail closed", () => {
  for(const response of [{ok:true,doc_id:docId},{ok:true,doc_id:"../wrong",snapshot_complete:true},{ok:false,erro:"RECIBO_HISTORICO_REQUER_REVISAO"},null]){
    const result=parseOperationalReceiptResult(response);
    assert.equal(result.ok,false);assert.equal("doc_id" in result,false);
  }
  assert.equal(parseOperationalReceiptResult(null,{message:"DB unavailable"}).ok,false);
});
test("both payment paths delegate receipt completion; no privileged writer remains", () => {
  const read=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
  for(const path of ["app/api/secretaria/balcao/pagamentos/route.ts","app/api/secretaria/pagamentos/processar/route.ts"]){
    const code=read(path);assert.match(code,/parseOperationalReceiptResult/);assert.doesNotMatch(code,/enrichOperationalReceiptSnapshot|supabaseServerRole/);
  }
});
