import * as React from "react";
import {test} from "node:test";
import assert from "node:assert/strict";
import {renderToStaticMarkup} from "react-dom/server";
import {academicDashboardLinks} from "../../src/components/layout/escola-admin/academic-dashboard-actions";
import AcademicDashboardAction from "../../src/components/layout/escola-admin/AcademicDashboardAction";
import {register} from "node:module";
// The Node render test does not bundle CSS Modules. Stub only the reviewed
// document stylesheet, leaving all production components and markup intact.
register(new URL("./lesson-plan-css-test-loader.mjs",import.meta.url));
const {default:OperacoesPainelHub}=await import("../../src/components/layout/operacoes/OperacoesPainelHub");
import {AcademicActionContext} from "../../src/components/layout/klasse/useAcademicActionSummary";
import {directorRouteAlias} from "../../src/lib/institutional-access/director-routes";
Object.assign(globalThis,{React});
test("both directors receive the same ordered pedagogical functions, with authorized portal aliases",()=>{
 const general=academicDashboardLinks("s"),pedagogical=academicDashboardLinks("s",()=>true);
 assert.equal(general.length,15);
 assert.deepEqual(pedagogical.map(x=>[x.label,x.description,x.icon,x.action]),general.map(x=>[x.label,x.description,x.icon,x.action]));
 for(const action of pedagogical)assert.notEqual(directorRouteAlias(action.href.slice("/escola/s".length),"diretor_pedagogico"),null,action.href);
 assert.ok(!general.some(x=>/financ|propina|matrícula|acesso|subscrição/i.test(x.label)));
 const restricted=academicDashboardLinks("s",area=>area==="notas"||area==="provas");
 assert.deepEqual(restricted.map(x=>x.label),["Gestão de notas","Central de provas"]);
});
test("the shared exam trigger is a dialog action for both directors",()=>{
 const action=academicDashboardLinks("s").find(x=>x.action)!;
 const html=renderToStaticMarkup(<AcademicDashboardAction {...action}><span>Icon</span></AcademicDashboardAction>);
 assert.match(html,/aria-haspopup="dialog"/);
 assert.match(html,/aria-expanded="false"/);
 assert.match(html,/Central de provas/);
});
const context={managed:true,school:"s",userId:"u",scope:"s:u",denied:false,forbidden:false,loading:false,refresh:()=>{},counts:{escolaId:"s",userId:"u",planos:3,reabertura:2,documentos:null,provas:1,fechos:null,academicAuthorized:true,examAuthorized:true}};
test("the canonical daily hub retains academic dialog triggers and omits financial workspaces",()=>{
 const html=renderToStaticMarkup(<AcademicActionContext.Provider value={context}><OperacoesPainelHub escolaId="s" academicOnly dashboardLayout academicPanels={{planos:true,reabertura:true,aulas:false}}/></AcademicActionContext.Provider>);
 assert.match(html,/Planos por rever/);assert.match(html,/Reabertura de notas/);
 assert.doesNotMatch(html,/Inadimplência|Recebimentos|Financeiro|Aulas de hoje|Matriz financeira/);
 const limited=renderToStaticMarkup(<AcademicActionContext.Provider value={context}><OperacoesPainelHub escolaId="s" academicOnly dashboardLayout academicPanels={{planos:false,reabertura:true,aulas:false}}/></AcademicActionContext.Provider>);
 assert.doesNotMatch(limited,/Planos por rever/);assert.match(limited,/Reabertura de notas/);
});
test("missing academic counts are unavailable, not zero decisions",()=>{
 const html=renderToStaticMarkup(<AcademicActionContext.Provider value={{...context,counts:null}}><OperacoesPainelHub escolaId="s" academicOnly dashboardLayout academicPanels={{planos:true,reabertura:true,aulas:false}}/></AcademicActionContext.Provider>);
 assert.match(html,/Não foi possível atualizar os pedidos académicos/);assert.match(html,/Tentar novamente/);
 assert.doesNotMatch(html,/Planos por rever|Reabertura de notas|Financeiro/);
});

test("compact daily layout is shared without mounting mixed operational panels",()=>{
 const render=(academicOnly:boolean)=>renderToStaticMarkup(<AcademicActionContext.Provider value={context}><OperacoesPainelHub escolaId="s" academicOnly={academicOnly} dashboardLayout academicPanels={{planos:true,reabertura:true,aulas:false}}/></AcademicActionContext.Provider>);
 const html=render(true);
 assert.match(html,/operations-daily-grid/);
 assert.match(html,/operations-metric-card/);
 assert.match(html,/Planos por rever/);
 assert.doesNotMatch(html,/Foco da operação|Gráficos|Inadimplência|Recebimentos|Matriz financeira/);
 const empty=renderToStaticMarkup(<AcademicActionContext.Provider value={context}><OperacoesPainelHub escolaId="s" academicOnly dashboardLayout academicPanels={{planos:false,reabertura:false,aulas:false}} afterCounters={<div>Conteúdo autorizado</div>}/></AcademicActionContext.Provider>);
 assert.match(empty,/Conteúdo autorizado/);
 assert.doesNotMatch(empty,/Acompanhamento diário|Reabertura de notas|Planos por rever/);
});
