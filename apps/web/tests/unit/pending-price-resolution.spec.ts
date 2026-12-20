import assert from "node:assert/strict";
import test from "node:test";
import { pendingClassPriceTarget, pendingPriceFields, pendingPriceGroups, pendingPriceMutation, pendingPriceValues, pendingPricePreview, priceResolutionEvidence, priceDiagnosticConfirmed } from "../../src/lib/financeiro/pending-price-resolution";
import type { SetupPriceTarget, SetupResolutionSnapshot, SetupPriceRule } from "../../src/lib/setupStateContract";

const rule: SetupPriceRule = { id:"rule",curso_id:"course",classe_id:null,valor_mensalidade:12000,valor_matricula:5000,valor_confirmacao:2000,dia_vencimento:null,multa_atraso_percentual:5,propina_zero_confirmada:false,updated_at:"2026-12-08T00:00:00Z" };
const due: SetupPriceTarget = {curso_id:"course",classe_id:"a",curso_nome:"Informática",classe_nome:"11.ª",reason:"preco",missing_amount:false,missing_due:true,rule};
const snapshot: SetupResolutionSnapshot = {session_id:"session",active:true,prices:[due,{...due,classe_id:"b",classe_nome:"12.ª"}]};

test("groups inherited rule only once while retaining each affected offer",()=>{
  const groups=pendingPriceGroups(snapshot,"preco");
  assert.equal(groups.length,1);
  assert.equal(groups[0].targets.length,2);
  assert.deepEqual(pendingPriceGroups(snapshot,"gratuidade"),[]);
});
test("a missing due date patches only that field, preserving price and other settings",()=>{
  assert.deepEqual(pendingPriceFields(due),["dia"]);
  assert.deepEqual(pendingPriceMutation(due,snapshot,2026,{...pendingPriceValues(due),dia:"10"}),{method:"PATCH",payload:{id:"rule",expected_updated_at:rule.updated_at,dia_vencimento:10}});
});
test("missing amount and due date are corrected together without overwriting enrolment",()=>{
  const target={...due,missing_amount:true,rule:{...rule,valor_mensalidade:null}};
  assert.deepEqual(pendingPriceFields(target),["propina","dia"]);
  assert.deepEqual(pendingPriceMutation(target,snapshot,2026,{...pendingPriceValues(target),propina:"12500,50",dia:"15"}).payload,{id:"rule",expected_updated_at:rule.updated_at,valor_mensalidade:12500.5,dia_vencimento:15});
});
test("new offer requires a complete price rule with explicit year and class",()=>{
  const target={...due,missing_amount:true,rule:null};
  const values={propina:"12000",matricula:"5000",confirmacao:"",dia:"10",multa:""};
  assert.deepEqual(pendingPriceMutation(target,snapshot,2026,values),{method:"POST",payload:{create_only:true,session_id:"session",ano_letivo:2026,curso_id:"course",classe_id:"a",valor_mensalidade:12000,valor_matricula:5000,valor_confirmacao:null,dia_vencimento:10,multa_atraso_percentual:0}});
  assert.throws(()=>pendingPriceMutation({...target,classe_id:null},snapshot,2026,values),/classe/);
  assert.throws(()=>pendingPriceMutation(target,{...snapshot,active:false},2026,values),/lectivo/);
  assert.throws(()=>pendingPriceMutation(target,snapshot,2026,{...values,propina:"0"}),/propina/);
});
test("free confirmation changes only explicit intent on an existing zero rule",()=>{
  const target:SetupPriceTarget={...due,reason:"gratuidade",missing_due:false,rule:{...rule,valor_mensalidade:0,dia_vencimento:10}};
  assert.deepEqual(pendingPriceMutation(target,snapshot,2026,pendingPriceValues(target),true),{method:"PATCH",payload:{id:"rule",expected_updated_at:rule.updated_at,confirmar_propina_zero:true}});
  assert.throws(()=>pendingPriceMutation(due,snapshot,2026,pendingPriceValues(due),true),/gratuidade/);
});
test("invalid or stale values never create a mutation",()=>{
  for (const dia of ["","0","32","1.5"]) assert.throws(()=>pendingPriceMutation(due,snapshot,2026,{...pendingPriceValues(due),dia}),/vencimento/);
  assert.throws(()=>pendingPriceMutation(due,{...snapshot,session_id:null},2026,{...pendingPriceValues(due),dia:"10"}),/lectivo/);
});


test("preview shows actual mutation fields and identifies a shared rule without inventing affected students",()=>{
 const preview=pendingPricePreview(due,snapshot,2026,{...pendingPriceValues(due),dia:"10"});
 assert.equal(preview.shared,true);
 assert.equal(preview.scope,"Regra do curso");
 assert.deepEqual(preview.changes,[{label:"Vencimento",before:"Não definido",after:"Dia 10"}]);
 assert.deepEqual(preview.pendingLabels,["11.ª · Informática","12.ª · Informática"]);
 assert.throws(()=>pendingPricePreview(due,snapshot,2026,{...pendingPriceValues(due),dia:"32"}),/vencimento/);
});

test("resolution evidence requires complete canonical snapshots and never treats a change of pending reason as resolved",()=>{
 const before={ok:true,ano_letivo:2026,metrics:{ofertas_sem_preco:2,ofertas_preco_zero_revisao:0},resolution:snapshot};
 const after={...before,metrics:{ofertas_sem_preco:0,ofertas_preco_zero_revisao:1},resolution:{...snapshot,prices:[{...due,reason:"gratuidade" as const}]}};
 assert.deepEqual(priceResolutionEvidence(before,after),{cleared:["12.ª · Informática"],remaining:1});
 assert.equal(priceResolutionEvidence(before,{...after,metrics:{ofertas_sem_preco:0,ofertas_preco_zero_revisao:0}}),null);
 assert.equal(priceResolutionEvidence(before,{...after,resolution:{...after.resolution,session_id:"other"}}),null);
 assert.equal(priceResolutionEvidence(before,{...after,ok:false}),null);
 assert.equal(priceDiagnosticConfirmed(after,["FINANCE_PRICING_MISSING","FINANCE_ZERO_PRICE_REVIEW"]),false);
 assert.equal(priceDiagnosticConfirmed({...after,metrics:{ofertas_sem_preco:0,ofertas_preco_zero_revisao:0},resolution:{...snapshot,prices:[]}},["FINANCE_PRICING_MISSING","FINANCE_ZERO_PRICE_REVIEW"]),true);
 assert.equal(priceDiagnosticConfirmed(undefined,["FINANCE_PRICING_MISSING"]),false);
 assert.equal(priceDiagnosticConfirmed(undefined,["TEAM_TEACHERS_MISSING"]),true);
});

test("a class selected under a school-wide zero rule creates only an exact override",()=>{
 const inherited={...rule,curso_id:null,valor_mensalidade:0,dia_vencimento:15};
 const target:SetupPriceTarget={...due,reason:"gratuidade",missing_due:false,rule:inherited};
 const sibling={...target,classe_id:"b"};
 const original={...snapshot,prices:[target,sibling]};
 const selected=pendingClassPriceTarget(target);
 const mutation=pendingPriceMutation(selected,original,2026,{...pendingPriceValues(target),propina:"25000"});
 assert.equal(mutation.method,"POST");
 assert.equal(mutation.payload.classe_id,"a");assert.equal(mutation.payload.curso_id,"course");
 assert.equal(mutation.payload.valor_matricula,5000);assert.equal(mutation.payload.valor_confirmacao,2000);
 assert.equal(mutation.payload.dia_vencimento,15);assert.equal(mutation.payload.multa_atraso_percentual,5);
 assert.equal(mutation.payload.id,undefined);assert.equal(target.rule?.valor_mensalidade,0);
 assert.equal(pendingPricePreview(selected,original,2026,{...pendingPriceValues(target),propina:"25000"}).pendingLabels.length,1);
 assert.throws(()=>pendingClassPriceTarget({...target,classe_id:null}),/classe/);
 const own={...target,rule:{...inherited,curso_id:"course",classe_id:"a"}};
 assert.equal(pendingClassPriceTarget(own),own);
});

test("override preview shows inherited values and only the selected course/class pair",()=>{
 const inherited={...rule,curso_id:null,valor_mensalidade:0,dia_vencimento:15};
 const target:SetupPriceTarget={...due,reason:"gratuidade",missing_due:false,rule:inherited};
 const otherCourse={...target,curso_id:"other-course",curso_nome:"Outro curso"};
 const sibling={...target,classe_id:"b",classe_nome:"12.ª"};
 const original={...snapshot,prices:[target,otherCourse,sibling]};
 const selected=pendingClassPriceTarget(target);
 const values={...pendingPriceValues(target),propina:"25000"};
 const preview=pendingPricePreview(selected,original,2026,values);
 assert.equal(preview.scope,"11.ª · Informática");
 assert.equal(preview.shared,false);
 assert.deepEqual(preview.pendingLabels,["11.ª · Informática"]);
 assert.equal(preview.changes.find(c=>c.label==="Propina mensal")?.before,"0 Kz");
 assert.deepEqual(preview.changes.find(c=>c.label==="Vencimento"),{label:"Vencimento",before:"Dia 15",after:"Dia 15"});
 assert.throws(()=>pendingPricePreview(selected,{...original,prices:[otherCourse,sibling]},2026,values),/confirmar a classe/);
 assert.throws(()=>pendingPricePreview(selected,{...original,prices:[target,target]},2026,values),/confirmar a classe/);
});
test("a new price without an inherited rule previews the selected class",()=>{
 const target={...due,missing_amount:true,rule:null};
 const values={propina:"12000",matricula:"5000",confirmacao:"",dia:"10",multa:""};
 const preview=pendingPricePreview(target,{...snapshot,prices:[target]},2026,values);
 assert.deepEqual(preview.pendingLabels,["11.ª · Informática"]);
 assert.equal(preview.changes.find(c=>c.label==="Propina mensal")?.before,"Não definido");
});
