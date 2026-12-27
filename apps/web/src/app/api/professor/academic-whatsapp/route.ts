import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import type { Database } from "~types/supabase";
export const dynamic="force-dynamic";
export const revalidate=0;
async function handle(req:Request,enabled:boolean|null){
 try{
  const s=await supabaseServerTyped<Database>();
  const {data}=await s.auth.getUser(); if(!data.user)return NextResponse.json({ok:false},{status:401});
  const escolaId=await resolveEscolaIdForUser(s,data.user.id,new URL(req.url).searchParams.get("escola_id"));
  if(!escolaId)return NextResponse.json({ok:false},{status:403});
  const r=await (s as any).rpc("academic_whatsapp_preference_v1",{p_escola_id:escolaId,p_enabled:enabled});
  if(r.error)return NextResponse.json({ok:false},{status:r.error.code==="42501"?403:503});
  return NextResponse.json({ok:true,available:r.data?.available===true,enabled:r.data?.enabled===true,verified:r.data?.verified===true},{headers:{"Cache-Control":"no-store"}});
 }catch{return NextResponse.json({ok:false},{status:503});}
}
export function GET(req:Request){return handle(req,null)}
export async function POST(req:Request){
 const body=await req.json().catch(()=>null);
 if(!body||typeof body.enabled!=="boolean"||Object.keys(body).length!==1)return NextResponse.json({ok:false},{status:400});
 return handle(req,body.enabled);
}
