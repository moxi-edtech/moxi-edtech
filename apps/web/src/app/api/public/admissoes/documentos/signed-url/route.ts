import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
// Legacy callers must not turn applicant-supplied identifiers into bearer access.
export async function POST() {
  return NextResponse.json({ok:false,error:"A visualização pública de documentos não está disponível."},{status:410,headers:{"Cache-Control":"private, no-store"}});
}
