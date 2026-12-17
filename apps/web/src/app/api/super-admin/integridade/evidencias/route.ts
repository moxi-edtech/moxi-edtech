import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
const send=(body:object,status=200)=>NextResponse.json(body,{status,headers});
const schema=z.object({caseId:z.string().uuid(),kind:z.enum(["identity","academic"])});
export async function GET(req:Request){
 const auth=await requireSuperAdminRoute();if(!auth.ok)return auth.response;
 const id=z.string().uuid().safeParse(new URL(req.url).searchParams.get("caseId"));
 if(!id.success)return send({ok:false,error:"Caso inválido."},400);
 const {data,error}=await (auth.supabase as any).rpc("student_integrity_admin_evidence",{p_case_id:id.data});
 if(error||!Array.isArray(data))return send({ok:false,error:"Não foi possível consultar as evidências."},503);
 return send({ok:true,items:data});
}
export async function POST(req:Request){
 const auth=await requireSuperAdminRoute();if(!auth.ok)return auth.response;
 const body=schema.safeParse(await req.json().catch(()=>null));
 if(!body.success)return send({ok:false,error:"Pedido inválido."},400);
 const {data,error}=await (auth.supabase as any).rpc("student_integrity_request_evidence",{p_case_id:body.data.caseId,p_kind:body.data.kind});
 if(error||typeof data!=="string")return send({ok:false,error:"Não foi possível enviar o pedido."},error?.code==="42501"?403:error?.code==="22023"?409:503);
 return send({ok:true,id:data});
}
