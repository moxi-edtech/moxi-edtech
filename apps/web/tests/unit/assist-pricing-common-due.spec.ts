import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTuitionDuePolicy, priceScopeComplete, uniformDueDay } from "../../src/lib/financeiro/tuition-due-policy";
const read=(path:string)=>readFileSync("src/"+path,"utf8");
test("common due is explicit, annual and never inferred from mixed or missing prices",()=>{
 assert.equal(uniformDueDay([]),null);assert.equal(uniformDueDay([{dia_vencimento:15},{dia_vencimento:15}]),15);
 assert.equal(uniformDueDay([{dia_vencimento:5},{dia_vencimento:15}]),null);
 assert.equal(uniformDueDay([{dia_vencimento:15},{dia_vencimento:null}]),null);
 const payload={ok:true,escola_id:"school",session_id:"year",ano_letivo:2026,active:true,common_day:15};
 assert.deepEqual(parseTuitionDuePolicy(payload,"school","year",2026),{commonDay:15,active:true});
 assert.equal(parseTuitionDuePolicy(payload,"other","year",2026),null);
 assert.equal(parseTuitionDuePolicy({...payload,common_day:29},"school","year",2026),null);
 assert.equal(parseTuitionDuePolicy({...payload,common_day:null},"school","year",2026)?.commonDay,null);
});
test("specific scope never silently becomes school-wide",()=>{
 assert.equal(priceScopeComplete({mode:"class",curso:"",classe:""}),false);
 assert.equal(priceScopeComplete({mode:"class",curso:"course",classe:"class"}),true);
 assert.equal(priceScopeComplete({mode:"course",curso:"",classe:""}),false);
 assert.equal(priceScopeComplete({mode:"school",curso:"",classe:""}),true);
 assert.equal(priceScopeComplete({mode:"school",curso:"course",classe:""}),false);
 const editor=read("components/financeiro/PropinasPrecosClient.tsx");
 assert.match(editor,/Definir propina/);assert.match(editor,/Seleccionar classe/);
 assert.match(editor,/expected_rules:rows\.map/);assert.match(editor,/onClick=\{\(\)=>open\(\[t\.classe\.id\]\)\}/);
});
test("the old Radar is not mounted and optional fee reviews remain in Assist",()=>{
 assert.doesNotMatch(read("components/layout/escola-admin/EscolaAdminDashboardContent.tsx"),/<RadarOperacional|radarAlerts/);
 assert.doesNotMatch(read("components/feedback/FeedbackSystem.tsx"),/export function RadarOperacional/);
 const assist=read("app/escola/[id]/(portal)/admin/configuracoes/_components/SistemaStatusContent.tsx");
 assert.match(assist,/feeConfigurationReviews\(feeFacts\)/);assert.match(assist,/<InlineServicePriceResolution/);
 assert.match(assist,/Taxas por verificar/);
});
