import assert from "node:assert/strict";
import test from "node:test";
import {quotePublicK12,parseQuoteStudents,publicK12PlanDetails} from "../../../../packages/commercial-pricing.mjs";
test("real ESM runtime shared by website and WhatsApp uses existing fiscal pricing",()=>{
 assert.equal(quotePublicK12("essencial",600,"mensal","sim").monthlyTotal,90000);
 assert.equal(quotePublicK12("profissional",1500,"anual","sim").annualTotal,1520000);
 assert.equal(quotePublicK12("essencial",601,"mensal","nao").plan,"profissional");
 assert.equal(quotePublicK12("profissional",2000,"mensal","nao").monthlyTotal,185000);
 assert.equal(quotePublicK12("premium","0","mensal","sim"),null);
 assert.equal(quotePublicK12("essencial",600,"anual","sim").annualTotal,920000);
 assert.equal(parseQuoteStudents("1.5"),null);
 assert.match(publicK12PlanDetails().fiscal,/10\.000 Kz/);
});
