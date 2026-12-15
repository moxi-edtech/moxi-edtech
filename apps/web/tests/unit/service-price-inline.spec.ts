import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { parseServicePrice,isServicePrice } from "../../src/lib/financeiro/service-price";
import { servicePricePayload } from "../../src/lib/financeiro/service-price-client";
test("catalog and inline use same amount validation and scoped compare-and-set payload",()=>{
 assert.equal(parseServicePrice("15000,25"),15000.25);
 assert.equal(parseServicePrice(""),null);assert.equal(parseServicePrice("-1"),null);assert.equal(parseServicePrice("1.234"),null);
 assert.equal(isServicePrice(0),true);assert.equal(isServicePrice(1.234),false);
 assert.deepEqual(servicePricePayload({id:"id",codigo:"SERV_REMATRICULA",ativo:true,valor_base:0},15000),{action:"update_price",id:"id",codigo:"SERV_REMATRICULA",ativo:true,expected_valor_base:0,valor_base:15000});
 const read=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
 const api=read("app/api/escola/[id]/admin/servicos/route.ts");
 assert.match(api,/update\(\{valor_base:payload.valor_base\}\)/);
 assert.match(api,/\.eq\("escola_id",escolaId\)\.eq\("codigo",payload.codigo\)\.eq\("ativo",payload.ativo\)/);
 assert.match(api,/\.eq\("valor_base",payload.expected_valor_base\)/);
 assert.match(read("components/financeiro/CatalogoTaxasClient.tsx"),/await saveServicePrice\(/);
 assert.match(read("components/financeiro/InlineServicePriceResolution.tsx"),/await saveServicePrice\(/);
});
