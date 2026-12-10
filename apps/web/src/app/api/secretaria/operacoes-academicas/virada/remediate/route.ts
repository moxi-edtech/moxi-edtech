import { NextResponse } from "next/server";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
export const dynamic="force-dynamic";
export const revalidate=0;
// Retired legacy endpoint. Technical operations now use the scoped support API.
export async function POST(){
  const auth=await requireSuperAdminRoute();
  if(!auth.ok)return auth.response;
  return NextResponse.json({ok:false,error:"Utilize Saúde da rede → Integridade no Super Admin."},{status:410,headers:{"Cache-Control":"private, no-store"}});
}
