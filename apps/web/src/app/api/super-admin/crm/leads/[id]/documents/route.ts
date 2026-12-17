import {NextResponse} from "next/server";
import {z} from "zod";
import {documentPreviewKind} from "@/lib/crm/document-preview";
import {requireCrmRoute} from "@/lib/auth/requireCrmRoute";
export const dynamic="force-dynamic";
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
export async function GET(req:Request,{params}:{params:Promise<{id:string}>}){
 const auth=await requireCrmRoute();if(!auth.ok)return auth.response;if(auth.area!=="admin")return json({error:"Sem permissão."},403);
 const {id}=await params;const page=Number(new URL(req.url).searchParams.get("page")??0);
 if(!z.string().uuid().safeParse(id).success||!Number.isSafeInteger(page)||page<0||page>10000)return json({error:"Pedido inválido."},400);
 const db=auth.supabase as any;
 const lead=await db.from("crm_leads").select("id,onboarding_request_id,archived_at").eq("id",id).maybeSingle();
 if(lead.error||!lead.data?.onboarding_request_id)return json({error:"Pedido indisponível."},404);
 const request=await db.from("onboarding_requests").select("id,status").eq("id",lead.data.onboarding_request_id).eq("crm_lead_id",id).maybeSingle();
 if(request.error||!request.data)return json({error:"Pedido indisponível."},404);
 const result=await db.from("onboarding_uploads").select("id,step_code,original_name,intake_category,status,rejection_reason,created_by,created_at,updated_at,file_path",{count:"exact"}).eq("onboarding_id",request.data.id).order("created_at",{ascending:false,nullsFirst:false}).order("id",{ascending:false}).range(page*25,page*25+24);
 if(result.error)return json({error:"Não foi possível carregar os documentos."},500);
 return json({requestId:request.data.id,status:request.data.status,archived:!!lead.data.archived_at,documents:(result.data??[]).map(({file_path,...doc}:any)=>({...doc,preview:documentPreviewKind(file_path)})),total:result.count??0});
}
