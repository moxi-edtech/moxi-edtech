import test from "node:test";
import assert from "node:assert/strict";
import {cashPayload,cashScope} from "./homologacao_financeiro_cash_baseline.mjs";
test("cash baseline restricts to two known students, exact debts, cash and no evidence",()=>{
 const p=cashPayload("alfa",0,"123-1");
 assert.equal(p.p_metodo,"cash");assert.equal(p.p_evidence_url,null);assert.equal(p.p_valor,25000);
 for(const v of [["prod",0,"1-1"],["alfa",2,"1-1"],["alfa",0,"foo"]])assert.throws(()=>cashPayload(...v),/CASH_SCOPE/);
 const row={id:"08600000-0000-4000-8000-000000001300",escola_id:p.p_escola_id,aluno_id:p.p_aluno_id,mensalidade_id:p.p_mensalidade_id,status:"voided",metodo:"cash",valor_pago:p.p_valor,evidence_url:null,fiscal_documento_id:null,reference:p.p_reference};
 assert.equal(cashScope(row,"alfa",0,"123-1"),row);
 for(const change of [{escola_id:cashPayload("beta",0,"123-1").p_escola_id},{valor_pago:99},{evidence_url:"untrusted"},{fiscal_documento_id:row.id},{status:"pending"}])assert.throws(()=>cashScope({...row,...change},"alfa",0,"123-1"),/CASH_ROW_SCOPE/);
});
