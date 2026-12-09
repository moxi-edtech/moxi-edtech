import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import type { Database } from "~types/supabase";
export const dynamic="force-dynamic";
export const revalidate=0;
// Replaced by the canonical post-year pending decisions endpoint.
export async function GET(){
  const db=await supabaseServerTyped<Database>();
  const {data:{user}}=await db.auth.getUser();
  if(!user)return NextResponse.json({ok:false,error:"Não autenticado"},{status:401});
  return NextResponse.json({ok:false,error:"Consulte as pendências na área Académico."},{status:410,headers:{"Cache-Control":"private, no-store"}});
}
