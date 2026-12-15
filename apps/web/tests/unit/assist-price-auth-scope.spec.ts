import test from "node:test";
import assert from "node:assert/strict";
import { fetchFinanceiroTabelas, invalidateFinanceiroTabelasCache, saveFinanceiroPriceRule } from "../../src/lib/financeiroTabelasClient";
import { setSetupStateAuthScope, getSetupStateAuthEpoch } from "../../src/lib/setupStateClient";

const params={escolaId:"school",anoLetivo:2026};
const response=(value:string)=>new Response(JSON.stringify({ok:true,items:[{id:value}]}),{status:200});
test("pricing reads never reuse another actor's cache or publish invalidated results",async()=>{
  const original=globalThis.fetch;
  let count=0;
  try{
    setSetupStateAuthScope("actor-A",true,"A");
    globalThis.fetch=async()=>response("first-"+(++count));
    assert.equal((await fetchFinanceiroTabelas(params)).items?.[0]?.id,"first-1");
    assert.equal((await fetchFinanceiroTabelas(params)).items?.[0]?.id,"first-1");
    setSetupStateAuthScope("actor-B",true,"B");
    assert.equal((await fetchFinanceiroTabelas(params)).items?.[0]?.id,"first-2");
    invalidateFinanceiroTabelasCache("school");
    let complete!:(r:Response)=>void;
    globalThis.fetch=()=>new Promise<Response>(r=>{complete=r;});
    const pending=fetchFinanceiroTabelas(params);
    invalidateFinanceiroTabelasCache("school");
    complete(response("stale"));
    assert.equal((await pending).ok,false);
    globalThis.fetch=async()=>response("fresh");
    assert.equal((await fetchFinanceiroTabelas(params)).items?.[0]?.id,"fresh");
    setSetupStateAuthScope(null,true,null);
    assert.equal((await fetchFinanceiroTabelas(params)).ok,false);
  }finally{globalThis.fetch=original;setSetupStateAuthScope(null,true,null);}
});
test("a write with obsolete identity cannot start; a late committed reply is not success for the new actor",async()=>{
  const original=globalThis.fetch;
  try{
    setSetupStateAuthScope("actor-A",true,"A");
    const epoch=getSetupStateAuthEpoch();
    let calls=0;
    globalThis.fetch=async()=>{calls++;return response("saved");};
    setSetupStateAuthScope("actor-B",true,"B");
    await assert.rejects(saveFinanceiroPriceRule("school","PATCH",{id:"rule",expected_updated_at:null},epoch),/Sessão alterada/);
    assert.equal(calls,0);
    let complete!:(r:Response)=>void;
    globalThis.fetch=()=>new Promise<Response>(r=>{complete=r;});
    const pending=saveFinanceiroPriceRule("school","PATCH",{id:"rule",expected_updated_at:null});
    setSetupStateAuthScope("actor-C",true,"C");
    complete(response("saved"));
    await assert.rejects(pending,/Verifique os valores guardados/);
  }finally{globalThis.fetch=original;setSetupStateAuthScope(null,true,null);}
});
