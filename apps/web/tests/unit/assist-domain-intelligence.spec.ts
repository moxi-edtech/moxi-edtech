import test from "node:test";
import assert from "node:assert/strict";
import { parsePriceRuleImpact } from "../../src/lib/financeiro/price-rule-impact";
import { priceResolutionReason } from "../../src/lib/setupContextualResolution";

const scope={escolaId:"school",sessionId:"year",year:2026,ruleId:"rule"};
const valid={ok:true,escola_id:"school",session_id:"year",ano_letivo:2026,rule_id:"rule",covered_pairs:3,covered_classes:2,active_enrollments:11};
test("impact uses the canonical rule population, not the pending list",()=>{
 assert.deepEqual(parsePriceRuleImpact(valid,scope),{coveredPairs:3,coveredClasses:2,activeEnrollments:11});
 assert.equal(parsePriceRuleImpact({...valid,active_enrollments:0},scope)?.activeEnrollments,0);
 for(const patch of [{escola_id:"other"},{session_id:"other"},{ano_letivo:2025},{rule_id:"other"},{covered_pairs:0},{covered_classes:4},{covered_classes:0},{active_enrollments:null},{active_enrollments:-1},{active_enrollments:"0"},{ok:false}])assert.equal(parsePriceRuleImpact({...valid,...patch},scope),null);
 assert.equal(parsePriceRuleImpact(undefined,scope),null);
});
test("import cannot classify an existing but invalid tuition rule as verified",()=>{
 assert.equal(priceResolutionReason({valor_mensalidade:100,dia_vencimento:null}),"preco");
 assert.equal(priceResolutionReason({valor_mensalidade:0,dia_vencimento:10}),"gratuidade");
 assert.equal(priceResolutionReason({valor_mensalidade:0,dia_vencimento:10,propina_zero_confirmada:true}),null);
 assert.equal(priceResolutionReason({valor_mensalidade:100,dia_vencimento:10}),null);
 assert.equal(priceResolutionReason({valor_mensalidade:null,dia_vencimento:10}),"preco");
});
