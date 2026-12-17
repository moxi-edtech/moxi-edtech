import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { feeConfigurationReviews, type OperationalReadiness } from "../../src/lib/setupStateContract";
import { derivePendencyPresentation } from "../../src/lib/config/hubStateConsolidation";
import { freePriceTransitions, isFreePriceTransition } from "../../src/lib/financeiro/service-price";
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
const operational: OperationalReadiness = {
 ok: true, ano_letivo: 2026,
 summary: { operational_ok: true, academico_ok: true, financeiro_ok: true, equipe_ok: true, horarios_ok: true, portais_ok: true },
 blockers: [],
};
test("fee unavailable is counted, never ready",()=>{
 for(const feeVisibility of ["unavailable","loading"] as const){
  const p=derivePendencyPresentation({readiness:operational,feeVisibility});
  assert.equal(p.ready,false);
  assert.notEqual(p.headline,"Escola pronta a funcionar");
  assert.equal(p.counts.indisponivel,1);
  assert.equal(p.counts.obrigatorio,0);
  assert.equal(p.counts.sugestao,0);
  assert.equal(p.groups.find(g=>g.key==="indisponivel")?.items[0]?.title,"Taxas por verificar");
 }
 const ready=derivePendencyPresentation({readiness:operational,feeVisibility:"ready"});
 assert.equal(ready.ready,true);
 assert.equal(ready.counts.indisponivel,0);
 const status=read("app/escola/[id]/(portal)/admin/configuracoes/_components/SistemaStatusContent.tsx");
 assert.match(status,/derivePendencyPresentation\(\{/);
 assert.match(status,/feeVisibility:\s*feeState/);
 assert.match(status,/const ready = presentation\.ready/);
 assert.match(status,/<PendencyOverview\s+presentation=\{presentation\}/);
});
test("manual zero needs gratuity confirmation, already-free does not",()=>{
 assert.equal(isFreePriceTransition(1000,0),true);
 assert.equal(isFreePriceTransition(0,0),false);
 assert.equal(isFreePriceTransition(1000,500),false);
 const items=[{id:"a",valor_base:1000},{id:"b",valor_base:0},{id:"c",valor_base:2000},{id:"d",valor_base:3000}];
 assert.deepEqual(freePriceTransitions(items,{a:"0",b:"0",c:"0",d:"1500"}).map(i=>i.id),["a","c"]);
 assert.deepEqual(freePriceTransitions(items,{a:"1000",b:"0",c:"2000",d:"3000"}),[]);
 const catalog=read("components/financeiro/CatalogoTaxasClient.tsx");
 assert.match(catalog,/freeTransitions\.length > 0 && !confirmFree\(freeTransitions\)/);
 assert.match(catalog,/isFreePriceTransition\(item\.valor_base, valor\) && !confirmFree/);
});
test("inactive year is refused by save handlers and prices API, reads stay open",()=>{
 const editor=read("components/financeiro/PropinasPrecosClient.tsx");
 assert.match(editor,/if \(!yearActive\) \{ setEditError\("Ano lectivo em consulta/);
 assert.match(editor,/if\(!yearActive\)\{setZeroError\("Ano lectivo em consulta/);
 const route=read("app/api/financeiro/tabelas/route.ts");
 assert.match(route,/requireActivePriceYear\(s,escolaId,anoLetivo,session_id\)/);
 assert.match(route,/requireActivePriceYear\(s,escolaId,p\.ano_letivo,p\.session_id\)/);
 assert.match(route,/requireActivePriceYear\(s,allowedEscolaId,existente\.ano_letivo\)/);
 assert.match(route,/sessions\[0\]\.ativo !== true/);
 assert.doesNotMatch(route.split("export async function GET")[1].split("export async function POST")[0],/requireActivePriceYear\(s,/);
});
test("denied optional fees are visibility info, not a mandatory pendency",()=>{
 const p=derivePendencyPresentation({readiness:operational,feeVisibility:"denied"});
 assert.equal(p.ready,true);
 assert.equal(p.counts.obrigatorio,0);
 assert.equal(p.counts.sugestao,0);
 assert.equal(p.counts.indisponivel,0);
 assert.equal(p.counts.visibilidade,1);
 assert.match(p.groups.find(g=>g.key==="visibilidade")?.items[0]?.detail??"",/não conta como pendência obrigatória/);
 const blocked=derivePendencyPresentation({
  readiness:{...operational,summary:{...operational.summary!,operational_ok:false},blockers:[{code:"FINANCE_PRICING_MISSING",title:"Propinas"}]},
  feeVisibility:"denied",
 });
 assert.equal(blocked.ready,false);
 assert.equal(blocked.counts.obrigatorio,1);
 assert.equal(blocked.counts.visibilidade,1);
 const overview=read("components/escola/settings/PendencyOverview.tsx");
 assert.match(overview,/presentation\.groups\.filter\(/);
 assert.match(overview,/visibleGroups\.map\(/);
 const status=read("app/escola/[id]/(portal)/admin/configuracoes/_components/SistemaStatusContent.tsx");
 assert.doesNotMatch(status,/feeState==="denied"\?1:0/);
});
