import {NextResponse} from "next/server";
import {supabaseServerRole} from "@/lib/supabaseServerRole";
import {messageReadSchema} from "@/lib/crm/message-inbox";
export const dynamic="force-dynamic";
export const runtime="nodejs";
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
async function handle(req:Request,params:Promise<{token:string}>,write:boolean){
 const {token:raw}=await params,token=raw.toUpperCase();
 if(!/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(token))return json({error:"Pedido indisponível."},404);
 let ids:string[]|null=null;
 if(write){
  if(req.headers.get("content-type")?.split(";")[0]!=="application/json")return json({error:"Pedido inválido."},415);
  const body=await req.text();if(body.length>5000)return json({error:"Pedido demasiado extenso."},413);
  let decoded:unknown;try{decoded=JSON.parse(body);}catch{return json({error:"Pedido inválido."},400);}
  const p=messageReadSchema.safeParse(decoded);if(!p.success)return json({error:"Pedido inválido."},400);ids=p.data.ids;
 }
 const {data,error}=await (supabaseServerRole() as any).rpc("crm_school_message_inbox",{p_token:token,p_read_ids:ids});
 if(error)return json({error:error.code==="P0001"?"Tente novamente mais tarde.":"Não foi possível consultar as mensagens."},error.code==="P0001"?429:error.code==="P0002"?404:error.code==="22023"?400:500);
 return json(data);
}
export async function GET(req:Request,{params}:{params:Promise<{token:string}>}){return handle(req,params,false);}
export async function PATCH(req:Request,{params}:{params:Promise<{token:string}>}){return handle(req,params,true);}
