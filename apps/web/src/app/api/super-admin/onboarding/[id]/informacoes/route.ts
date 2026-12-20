import {NextResponse} from "next/server";
import {z} from "zod";
import {requireCrmRoute} from "@/lib/auth/requireCrmRoute";
import {presentIntakeLogos,applyApprovedIntakeLogo} from "@/lib/crm/school-intake-logo";
import {supabaseServerRole} from "@/lib/supabaseServerRole";
import {intakeReviewSchema} from "@/lib/crm/school-intake";
export const dynamic="force-dynamic";
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
export async function GET(_req:Request,{params}:{params:Promise<{id:string}>}){
 const auth=await requireCrmRoute();if(!auth.ok)return auth.response;if(auth.area!=="admin")return json({error:"Sem permissão."},403);
 const {id}=await params;if(!z.string().uuid().safeParse(id).success)return json({error:"Pedido inválido."},400);
 const db=auth.supabase as any;
 const [r,i]=await Promise.all([db.from("onboarding_requests").select("id,status,updated_at").eq("id",id).maybeSingle(),db.from("crm_school_intake").select("section,revision,status,data,reason,updated_at").eq("onboarding_id",id)]);
 if(r.error||i.error)return json({error:"Não foi possível carregar."},500);
 if(!r.data)return json({error:"Pedido indisponível."},404);
 return json({request:r.data,entries:await presentIntakeLogos(supabaseServerRole(),i.data??[],id,true)});
}
export async function PATCH(req:Request,{params}:{params:Promise<{id:string}>}){
 const auth=await requireCrmRoute();if(!auth.ok)return auth.response;if(auth.area!=="admin")return json({error:"Sem permissão."},403);
 const {id}=await params;const p=intakeReviewSchema.safeParse(await req.json().catch(()=>null));
 if(!z.string().uuid().safeParse(id).success||!p.success||req.headers.get("content-type")?.split(";")[0]!=="application/json")return json({error:"Confira os dados."},400);
 const v=p.data;const {error}=await (auth.supabase as any).rpc("crm_review_school_intake",{p_id:id,p_section:v.section,p_revision:v.revision,p_decision:v.decision,p_reason:v.reason,p_expected:v.updated_at});
 if(error)return json({error:error.code==="40001"?"O pedido mudou. Actualize.":"Não foi possível guardar a revisão."},error.code==="40001"?409:error.code==="42501"?403:400);
 return json({ok:true});
}

// Retry branding only; never repeat school creation or credential delivery.
export async function POST(_req:Request,{params}:{params:Promise<{id:string}>}){
 const auth=await requireCrmRoute();if(!auth.ok)return auth.response;if(auth.area!=="admin")return json({error:"Sem permissão."},403);
 const {id}=await params;if(!z.string().uuid().safeParse(id).success)return json({error:"Pedido inválido."},400);
 const {data,error}=await (auth.supabase as any).from("onboarding_requests").select("escola_id,status").eq("id",id).maybeSingle();
 if(error||!data?.escola_id||data.status!=="activo")return json({error:"Pedido indisponível."},409);
 const result=await applyApprovedIntakeLogo(id,data.escola_id);
 return json(result,result.ok?200:503);
}
