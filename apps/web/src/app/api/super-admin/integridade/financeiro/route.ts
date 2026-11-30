import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
export async function GET(req:Request) {
 const auth=await requireSuperAdminRoute();if(!auth.ok)return auth.response;
 const id=z.string().uuid().safeParse(new URL(req.url).searchParams.get("caseId"));
 if(!id.success)return NextResponse.json({ok:false,error:"Caso inválido."},{status:400,headers});
 const {data,error}=await (auth.supabase as any).rpc("student_integrity_financial_diagnosis",{p_case_id:id.data});
 if(error||!data)return NextResponse.json({ok:false,error:"Diagnóstico financeiro indisponível."},{status:503,headers});
 return NextResponse.json({ok:true,item:data},{headers});
}
