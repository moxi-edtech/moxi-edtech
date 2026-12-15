import assert from "node:assert/strict";
import test from "node:test";
import { createAssistSessionMetrics, nextAssistDeferral } from "../../src/lib/assistant/operational-assist-session";
import { contextualQueueCodes } from "../../src/lib/setupContextualResolution";

test("session metrics contain only bounded aggregate outcomes, no identifiers",()=>{
 const metrics=createAssistSessionMetrics();
 metrics.record("shown");metrics.record("deferred");metrics.record("opened");
 metrics.record("verified",1200);metrics.record("verified",Number.NaN);
 const result=metrics.snapshot();
 assert.equal(result.counts.shown,1);
 assert.equal(result.counts.verified,2);
 assert.equal(result.timedVerifications,1);
 assert.equal(result.verifiedDurationMs,1200);
 result.counts.shown=999;
 assert.equal(metrics.snapshot().counts.shown,1);
 metrics.reset();
 assert.equal(metrics.snapshot().counts.verified,0);
});
test("explicit deferral backoff is capped and has no timers",()=>{
 assert.deepEqual(nextAssistDeferral(0,10),{count:1,until:7200010});
 assert.deepEqual(nextAssistDeferral(1,10),{count:2,until:14400010});
 assert.deepEqual(nextAssistDeferral(99,10),{count:3,until:28800010});
});
test("queue is opt-in over actual mandatory findings, not a new task store",()=>{
 const state={escola_id:"school",actor_id:"actor",ano_letivo_id:"year",ano_letivo_ativo:true,ano_letivo:2026,operational_readiness:{ok:true,ano_letivo:2026,blockers:[{code:"TEAM_TEACHERS_MISSING",title:"Professores"},{code:"FINANCE_IBAN_MISSING",title:"IBAN"},{code:"PORTAL_ALUNO_DISABLED"},{code:"UNKNOWN"},{code:"ACADEMIC_ROOMS_REVIEW"}],resolution:{session_id:"year",active:true,prices:[]}}};
 const result=contextualQueueCodes(state);
 assert.deepEqual(new Set(result),new Set(["TEAM_TEACHERS_MISSING","FINANCE_IBAN_MISSING"]));
 assert.equal(result.length,2);
 assert.deepEqual(contextualQueueCodes({...state,operational_readiness_unavailable:true}),[]);
 assert.deepEqual(contextualQueueCodes({...state,ano_letivo_ativo:false}),[]);
 assert.deepEqual(contextualQueueCodes({...state,operational_readiness:{...state.operational_readiness,blockers:[]},blockers:[{code:"TEAM_TEACHERS_MISSING"}]}),[]);
});
