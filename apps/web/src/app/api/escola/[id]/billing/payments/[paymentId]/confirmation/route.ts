import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabaseServer";
import { isEscolaUuid } from "@/lib/tenant/escolaSlug";
import { buildSaasPaymentConfirmation, type BillingConfirmation } from "@/lib/billing/payment-confirmation-pdf";
export const dynamic="force-dynamic";
export const runtime="nodejs";
const fail=(status:number)=>NextResponse.json({ok:false,error:"Confirmação indisponível."},{status,headers:{"Cache-Control":"private, no-store"}});
export async function GET(_:Request,{params}:{params:Promise<{id:string;paymentId:string}>}){
  try{
    const {id,paymentId}=await params;
    if(!isEscolaUuid(id)||!isEscolaUuid(paymentId))return fail(404);
    const db=await supabaseServer();
    const {data:{user},error:authError}=await db.auth.getUser();
    if(authError||!user)return fail(401);
    const result=await (db as any).rpc("saas_billing_confirmation",{p_school:id,p_payment:paymentId});
    if(result.error)return fail(result.error.code==="42501"?403:503);
    if(!result.data||result.data.payment_id!==paymentId)return fail(404);
    const bytes=await buildSaasPaymentConfirmation(result.data as BillingConfirmation);
    return new Response(new Uint8Array(bytes),{headers:{"Content-Type":"application/pdf","Content-Disposition":'attachment; filename="KLASSE-confirmacao-'+paymentId+'.pdf"',"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
  }catch{return fail(503);}
}
