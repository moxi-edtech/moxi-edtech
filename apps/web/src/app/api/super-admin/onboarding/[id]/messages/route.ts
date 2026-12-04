import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";
export const dynamic="force-dynamic";
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const uuid=z.string().uuid();
export async function GET(_req:Request,{params}:{params:Promise<{id:string}>}){
 const auth=await requireCrmRoute(); if(!auth.ok)return auth.response;
 if(auth.area!=="admin")return json({error:"Sem permissão."},403);
 const {id}=await params; if(!uuid.safeParse(id).success)return json({error:"Pedido inválido."},400);
 const db=auth.supabase as any;
 const [r,m]=await Promise.all([
  db.from("onboarding_requests").select("id,status").eq("id",id).maybeSingle(),
  db.from("onboarding_doubts").select("id,sender_type,sender_name,message,created_at").eq("onboarding_id",id).order("created_at",{ascending:false}).order("id").limit(100),
 ]);
 if(r.error||m.error)return json({error:"Não foi possível carregar as mensagens."},500);
 if(!r.data)return json({error:"Pedido não encontrado."},404);
 return json({messages:(m.data??[]).reverse(),status:r.data.status});
}
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
 const auth=await requireCrmRoute(); if(!auth.ok)return auth.response;
 if(auth.area!=="admin")return json({error:"Sem permissão."},403);
 if(req.headers.get("content-type")?.split(";")[0]!=="application/json")return json({error:"Pedido inválido."},415);
 const {id}=await params;const body=z.object({message:z.string().trim().min(2).max(4000)}).strict().safeParse(await req.json().catch(()=>null));
 if(!uuid.safeParse(id).success||!body.success)return json({error:"Confira a mensagem."},400);
 const r=await (auth.supabase as any).rpc("crm_reply_school",{p_id:id,p_message:body.data.message});
 if(r.error)return json({error:"Não foi possível enviar a mensagem."},r.error.code==="42501"?403:r.error.code==="P0002"?404:400);
 return json({message:r.data});
}
