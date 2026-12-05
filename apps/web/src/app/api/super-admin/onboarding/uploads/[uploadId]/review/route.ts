import {NextResponse} from "next/server";
import {z} from "zod";
import {requireCrmRoute} from "@/lib/auth/requireCrmRoute";
export const dynamic="force-dynamic";
const ReviewSchema=z.object({
 status:z.enum(["aprovado","rejeitado"]),
 rejection_reason:z.string().trim().max(500).optional(),
 onboarding_id:z.string().uuid().optional(),
 updated_at:z.string().datetime({offset:true}).nullable().optional(),
}).strict().refine(v=>v.status!=="rejeitado"||(v.rejection_reason??"").length>=2);
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
export async function POST(req:Request,{params}:{params:Promise<{uploadId:string}>}){
 const auth=await requireCrmRoute();if(!auth.ok)return auth.response;if(auth.area!=="admin")return json({error:"Sem permissão."},403);
 if(req.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return json({error:"Pedido inválido."},415);
 const {uploadId}=await params;const parsed=ReviewSchema.safeParse(await req.json().catch(()=>null));
 if(!z.string().uuid().safeParse(uploadId).success||!parsed.success)return json({error:"Confira a decisão e o motivo da correcção."},400);
 const db=auth.supabase as any;
 // Older activation clients may omit the stamp; the canonical RPC still checks
 // the exact snapshot and serializes the document, request and workflow writes.
 const d=parsed.data;
 let requestId=d.onboarding_id,expected=d.updated_at;
 if(!requestId||expected===undefined){
  const found=await db.from("onboarding_uploads").select("onboarding_id,updated_at").eq("id",uploadId).maybeSingle();
  if(found.error||!found.data||requestId&&requestId!==found.data.onboarding_id)return json({error:"Documento indisponível."},404);
  requestId=found.data.onboarding_id;expected=expected===undefined?found.data.updated_at:expected;
 }
 const {data,error}=await db.rpc("crm_review_school_document",{p_upload_id:uploadId,p_onboarding_id:requestId,p_expected:expected??null,p_status:d.status,p_reason:d.rejection_reason??null});
 if(error)return json({error:error.code==="40001"?"O documento mudou ou já foi validado. Actualize a lista.":error.code==="P0002"?"Documento indisponível.":error.code==="42501"?"Sem permissão.":"Não foi possível guardar a revisão."},error.code==="40001"?409:error.code==="P0002"?404:error.code==="42501"?403:error.code==="22023"?400:500);
 return json(data);
}
