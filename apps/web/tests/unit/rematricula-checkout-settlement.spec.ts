import test from "node:test";
import assert from "node:assert/strict";
import { inspectSettledRematriculaCheckout, isDeferredBalcaoCheckout } from "../../src/lib/rematricula/checkout-settlement";
const order = { id:"order", valor_cobrado:300, contexto:{origem:"rematricula_balcao",idempotency_key:"batch",payment_confirmation_mode:"segregated"} };
const items = [{id:"month",tipo:"mensalidade",preco:100},{id:"fee",tipo:"servico",preco:200}];
const rows = items.map((item,index)=>({id:`p${index}`,status:"settled",valor_pago:item.preco,mensalidade_id:index===0?item.id:null,metodo:"tpa",created_by:"secretary",settled_by:"finance",settled_at:"2026-12-14",meta:{pedido_id:"order",batch_idempotency_key:"batch",batch_fingerprint:"fingerprint",batch_index:index,emitir_recibo:index===1,itens:items}}));
test("resume only after the complete original checkout is independently confirmed",()=>{
 assert.equal(isDeferredBalcaoCheckout(order),true);
 assert.deepEqual(inspectSettledRematriculaCheckout(order,rows),{ready:true,terminalId:"p1"});
 assert.equal(inspectSettledRematriculaCheckout(order,[rows[1]]).ready,false);
 assert.equal(inspectSettledRematriculaCheckout(order,[rows[0],{...rows[1],status:"pending"}]).ready,false);
 assert.equal(inspectSettledRematriculaCheckout(order,[rows[0],{...rows[1],settled_by:"secretary"}]).ready,false);
 assert.equal(inspectSettledRematriculaCheckout(order,[rows[0],{...rows[1],meta:{...rows[1].meta,pedido_id:"other"}}]).ready,false);
 assert.equal(inspectSettledRematriculaCheckout(order,[rows[0],{...rows[1],valor_pago:199}]).ready,false);
 assert.equal(inspectSettledRematriculaCheckout(order,[rows[0],rows[0]]).ready,false);
 assert.equal(inspectSettledRematriculaCheckout(order,rows.map(row=>({...row,metodo:"cash",settled_by:"secretary"}))).ready,true);
});
