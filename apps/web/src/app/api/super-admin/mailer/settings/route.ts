import { NextResponse } from "next/server";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { getInstitutionalEmailSettings } from "@/lib/mailer";

export const dynamic="force-dynamic";
export async function GET(){
  const auth=await requireSuperAdminRoute();
  if(!auth.ok)return auth.response;
  return NextResponse.json({ok:true,data:getInstitutionalEmailSettings()},{headers:{"Cache-Control":"private, no-store"}});
}
