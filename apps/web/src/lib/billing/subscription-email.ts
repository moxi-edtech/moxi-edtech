export type BillingEmailData = { amount_kz?: number; due_on?: string; milestone?: number; contract_end?: string; paid_on?: string; reason?: string; reference?: string };
const money=(value: number)=>new Intl.NumberFormat("pt-PT").format(value)+" Kz";
const date=(value?:string)=>value?.split("-").reverse().join("/")??"";
export function billingEmailCopy(kind:string,d:BillingEmailData) {
  if(!d || typeof d!=="object")throw new Error("BILLING_EMAIL_INVALID");
  if(kind==="charge"){
    if(!Number.isSafeInteger(d.amount_kz)||!d.due_on||![7,3,0,-1,-7].includes(d.milestone??99))throw new Error("BILLING_EMAIL_INVALID");
    const title=d.milestone!<0?"Mensalidade vencida":d.milestone===0?"A mensalidade vence hoje":"Próximo vencimento";
    return {title,preview:"Consulte a mensalidade da sua escola.",message:"Mensalidade: "+money(d.amount_kz!)+".\nVencimento: "+date(d.due_on)+".\nConsulte os dados bancários actualizados e envie o comprovativo na Assinatura KLASSE."};
  }
  if(kind==="renewal"){
    if(!d.contract_end)throw new Error("BILLING_EMAIL_INVALID");
    return {title:"Renovação do contrato",preview:"O seu contrato termina em breve.",message:"O contrato termina em "+date(d.contract_end)+". Consulte a assinatura e regularize as mensalidades anteriores para renovar."};
  }
  if(kind==="confirmed"){
    if(!Number.isSafeInteger(d.amount_kz)||!d.reference)throw new Error("BILLING_EMAIL_INVALID");
    return {title:"Pagamento confirmado",preview:"O KLASSE confirmou a transferência.",message:"Valor confirmado: "+money(d.amount_kz!)+".\nReferência: "+d.reference+".\nA confirmação de pagamento está disponível no histórico da assinatura."};
  }
  if(kind==="rejected"){
    if(!d.reason)throw new Error("BILLING_EMAIL_INVALID");
    return {title:"Comprovativo por corrigir",preview:"Consulte a decisão sobre o comprovativo.",message:"O comprovativo enviado não foi validado.\nMotivo: "+d.reason+"\nConsulte a assinatura e envie um novo comprovativo."};
  }
  throw new Error("BILLING_EMAIL_INVALID");
}
