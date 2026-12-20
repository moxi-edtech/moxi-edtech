export type AdmissionLedgerRow = { id:string; status:string; valor_pago:number|string|null; mensalidade_id:string|null; meta:unknown };
/** A persisted enrolment is not a receipt. One complete recorded operation must be proven. */
export function readAdmissionLedger(rows: AdmissionLedgerRow[], expectedClassMatches: boolean) {
  if(!expectedClassMatches || !rows.length || rows.length>33) return null;
  const meta = (row:AdmissionLedgerRow) => row.meta && typeof row.meta==="object"&&!Array.isArray(row.meta)?row.meta as Record<string,unknown>:{};
  const keys=new Set(rows.map(row=>String(meta(row).batch_idempotency_key??row.id)));
  if(keys.size!==1 || new Set(rows.map(row=>row.id)).size!==rows.length) return null;
  const cents=(value:unknown) => {
    if(typeof value!=="number"&&typeof value!=="string")return null;
    if(!/^\d+(?:\.\d{1,2})?$/.test(String(value)))return null;
    const result=Math.round(Number(value)*100);
    return Number.isSafeInteger(result)&&result>0?result:null;
  };
  const expected=cents(meta(rows[0]!).valor_total);
  const amounts=rows.map(row=>cents(row.valor_pago));
  if(expected===null || rows.some(row=>cents(meta(row).valor_total)!==expected)||amounts.some(value=>value===null))return null;
  const total=amounts.reduce<number>((sum,value)=>sum+(value??0),0);
  const representative=rows.find(row=>row.mensalidade_id===null && (meta(row).descricao_item==="Matrícula" || rows.length===1));
  if(!representative || total!==expected || !Number.isSafeInteger(total))return null;
  if(rows.every(row=>row.status==="settled"))return {pagamento_id:representative.id,payment_status:"settled" as const};
  if(rows.every(row=>row.status==="pending"||row.status==="settled")&&rows.some(row=>row.status==="pending"))return {pagamento_id:representative.id,payment_status:"pending" as const};
  return null;
}
