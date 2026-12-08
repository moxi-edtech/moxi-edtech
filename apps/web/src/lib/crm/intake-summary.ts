// List reads only the submission metadata. The complete payload stays on the
// authenticated request detail endpoint, and the review RPC owns canonical writes.
export type IntakeSummary = {pending:number;latestAt:string|null};
export type IntakeLinkedRequest = {
 id:string;crm_lead_id:string|null;status:string;
 crm_school_intake:{status:string;updated_at:string}[]|null;
};
export function summarizeIntake(lead:{id:string;onboarding_request_id:string|null;archived_at?:string|null},request:IntakeLinkedRequest|undefined):IntakeSummary|null{
 if(lead.archived_at||!request||request.id!==lead.onboarding_request_id||request.crm_lead_id!==lead.id||!["pendente","em_configuracao"].includes(request.status))return null;
 const rows=request.crm_school_intake??[];
 const pending=rows.filter(row=>row.status==="pendente");
 return {pending:pending.length,latestAt:rows.reduce<string|null>((latest,row)=>!latest||row.updated_at>latest?row.updated_at:latest,null)};
}
