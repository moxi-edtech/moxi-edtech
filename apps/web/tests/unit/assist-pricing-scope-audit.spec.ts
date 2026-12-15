import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { feeConfigurationReviews } from "../../src/lib/setupStateContract";
const read=(p:string)=>readFileSync("src/"+p,"utf8");
const base={offers:3,matricula_zero:0,confirmacao_zero:0,confirmacao_sem_valor_proprio:0,servico_rematricula:null};
test("missing general rematriculation fee is not a false alert when every class has its own",()=>{
 assert.deepEqual(feeConfigurationReviews(base),[]);
 const reviews=feeConfigurationReviews({...base,confirmacao_sem_valor_proprio:2});
 assert.equal(reviews.length,1);assert.equal(reviews[0].count,2);
 assert.match(reviews[0].title,/Taxa geral/);assert.doesNotMatch(reviews[0].detail,/ofertas|serviço/i);
});
test("inactive year is read-only and common due change is informed",()=>{
 const editor=read("components/financeiro/PropinasPrecosClient.tsx");
 assert.match(editor,/Ano lectivo em consulta: os preços/);
 assert.match(editor,/!yearActive/);assert.match(editor,/dias anteriores não são restaurados/);
 assert.match(editor,/passam a ter preço próprio e deixam de seguir/);
 assert.match(editor,/sem excepções por classe ou curso/);
});
test("catalogue scope is explicit and zeroing needs confirmation; radar copy is gone",()=>{
 const catalog=read("components/financeiro/CatalogoTaxasClient.tsx");
 assert.match(catalog,/Taxa geral da escola: aplica-se às classes sem taxa própria/);
 assert.match(catalog,/window\.confirm\(item\.codigo==="SERV_REMATRICULA"/);
 assert.doesNotMatch(read("components/layout/escola-admin/QuickActionsSection.tsx"),/cockpit/i);
 assert.doesNotMatch(read("components/layout/escola-admin/EscolaAdminDashboardContent.tsx"),/import AcademicSection/);
});
test("fee unavailable or denied is counted, never ready",()=>{
 const status=read("app/escola/[id]/(portal)/admin/configuracoes/_components/SistemaStatusContent.tsx");
 assert.match(status,/feeState==="denied"/);assert.match(status,/!feeUnverified/);
});
