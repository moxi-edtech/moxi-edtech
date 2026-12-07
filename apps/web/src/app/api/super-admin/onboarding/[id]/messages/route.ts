import { NextResponse } from "next/server";
import { z } from "zod";
import {messageReadSchema} from "@/lib/crm/message-inbox";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";
export const dynamic="force-dynamic";
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const uuid=z.string().uuid();
async function inbox(req:Request,params:Promise<{id:string}>,write:boolean){
 const auth=await requireCrmRoute();if(!auth.ok)return auth.response;if(auth.area!=="admin")return json({error:"Sem permissão."},403);
 const {id}=await params;if(!uuid.safeParse(id).success)return json({error:"Pedido inválido."},400);
 let ids:string[]|null=null;
 if(write){
  if(req.headers.get("content-type")?.split(";")[0]!=="application/json")return json({error:"Pedido inválido."},415);
  const raw=await req.text();if(raw.length>5000)return json({error:"Pedido demasiado extenso."},413);
  let body:unknown;try{body=JSON.parse(raw);}catch{return json({error:"Pedido inválido."},400);}
  const p=messageReadSchema.safeParse(body);if(!p.success)return json({error:"Pedido inválido."},400);ids=p.data.ids;
 }
 const {data,error}=await (auth.supabase as any).rpc("crm_admin_message_inbox",{p_id:id,p_read_ids:ids});
 if(error)return json({error:"Não foi possível carregar as mensagens."},error.code==="42501"?403:error.code==="P0002"?404:error.code==="22023"?400:500);
 return json(data);
}
export async function GET(req:Request,{params}:{params:Promise<{id:string}>}){return inbox(req,params,false);}
export async function PATCH(req:Request,{params}:{params:Promise<{id:string}>}){return inbox(req,params,true);}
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
