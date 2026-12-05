import test from "node:test";
import assert from "node:assert/strict";
import {summarizeIntake,type IntakeLinkedRequest} from "../../src/lib/crm/intake-summary";
const lead={id:"lead-a",onboarding_request_id:"request-a",archived_at:null};
const request:IntakeLinkedRequest={id:"request-a",crm_lead_id:"lead-a",status:"pendente",crm_school_intake:[
 {status:"pendente",updated_at:"2026-12-04T10:00:00Z"},
 {status:"aprovado",updated_at:"2026-12-04T11:00:00Z"},
 {status:"corrigir",updated_at:"2026-12-04T12:00:00Z"},
]};
test("badge counts only pending submissions, independent of canonical data",()=>{
 assert.deepEqual(summarizeIntake(lead,request),{pending:1,latestAt:"2026-12-04T12:00:00Z"});
 assert.equal(summarizeIntake(lead,{...request,crm_school_intake:[]})?.pending,0);
 assert.equal(summarizeIntake(lead,{...request,crm_school_intake:request.crm_school_intake!.map(row=>({...row,status:"aprovado"}))})?.pending,0);
});
test("intake metadata requires reciprocal binding and active request",()=>{
 for(const r of [undefined,{...request,id:"request-b"},{...request,crm_lead_id:"lead-b"},{...request,status:"cancelado"},{...request,status:"activo"}])assert.equal(summarizeIntake(lead,r),null);
 assert.equal(summarizeIntake({...lead,archived_at:"2026-12-04"},request),null);
 assert.equal(summarizeIntake({...lead,onboarding_request_id:null},request),null);
});
