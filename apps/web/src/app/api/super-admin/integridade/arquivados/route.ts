import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers});
export async function GET(req:Request){
 const auth=await requireSuperAdminRoute();
 if(!auth.ok)return auth.response;
 const raw=new URL(req.url).searchParams.get("after");
 const cursor=z.string().uuid().nullable().safeParse(raw);
 if(!cursor.success)return reply({ok:false,error:"Cursor inválido."},400);
 const {data,error}=await (auth.supabase as any).rpc("archived_student_integrity_cases",{p_after:cursor.data,p_limit:26});
 if(error||!Array.isArray(data)){
   // A deployment without the migration must not appear healthy.
   return reply({ok:false,error:"Diagnóstico de integridade indisponível."},503);
 }
 return reply({ok:true,items:data.slice(0,25),hasMore:data.length>25});
}
