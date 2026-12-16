import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
test("the Assist resolver itself exposes independent common due and class-specific price, with the canonical writers",()=>{
 const src=read("components/financeiro/PendingPriceResolution.tsx");
 assert.match(src,/Definir vencimento comum/);assert.match(src,/Mesmo vencimento para todas as classes/);
 assert.match(src,/collection_policy:true/);assert.match(src,/expected_rules:dueEdit.rows.map/);
 assert.match(src,/fetchCompleteFinanceiroPriceRows<DueRow>/);
 assert.match(src,/Definir por classe/);assert.match(src,/pendingClassPriceTarget\(target\)/);
 assert.match(src,/save\(selectedTarget\)/);assert.match(src,/pendingPricePreview\(selectedTarget/);
 assert.match(src,/Alterar regra comum/);assert.match(src,/Confirmar gratuidade da regra comum/);
 const editor=read("components/financeiro/PropinasPrecosClient.tsx");
 assert.match(editor,/fetchCompleteFinanceiroPriceRows<Price>/);
});
