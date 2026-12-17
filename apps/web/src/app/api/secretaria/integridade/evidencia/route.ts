import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
const send=(body:object,status=200)=>NextResponse.json(body,{status,headers});
const uuid=z.string().uuid();
const schema=z.object({id:uuid,response:z.string().trim().min(5).max(2000),documentReference:z.string().trim().min(3).max(300)});
export async function GET(req:Request){
 const id=uuid.safeParse(new URL(req.url).searchParams.get("id"));
 if(!id.success)return send({ok:false,error:"Pedido inválido."},400);
 const s=await supabaseServerTyped<any>();
 const {data,error}=await s.rpc("student_integrity_school_evidence",{p_request_id:id.data});
 if(error||!data)return send({ok:false,error:"Pedido indisponível."},error?.code==="42501"?403:503);
 return send({ok:true,item:data});
}
export async function POST(req:Request){
 const body=schema.safeParse(await req.json().catch(()=>null));
 if(!body.success)return send({ok:false,error:"Indique a confirmação e a referência do documento."},400);
 const s=await supabaseServerTyped<any>();
 const {data,error}=await s.rpc("student_integrity_submit_evidence",{p_request_id:body.data.id,p_response:body.data.response,p_document_reference:body.data.documentReference});
 if(error||data?.ok!==true)return send({ok:false,error:"Não foi possível guardar a confirmação."},error?.code==="42501"?403:error?.code==="P0001"?409:503);
 return send({ok:true});
}
