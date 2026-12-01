import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
export const dynamic = "force-dynamic";
const noStore = {"Cache-Control":"private, no-store"};
const respond = (data:object,status=200) => NextResponse.json(data,{status,headers:noStore});
export async function GET(req:Request) {
  const auth=await requireSuperAdminRoute();
  if(!auth.ok) return auth.response;
  const after=new URL(req.url).searchParams.get("after");
  if(after && !z.string().uuid().safeParse(after).success) return respond({ok:false,error:"Cursor inválido."},400);
  const {data,error}=await (auth.supabase as any).rpc("student_integrity_super_admin_list",{p_after:after,p_limit:26});
  if(error || !Array.isArray(data)) return respond({ok:false,error:"Integridade de dados indisponível."},503);
  return respond({ok:true,items:data.slice(0,25),hasMore:data.length>25});
}
