import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";
export const dynamic="force-dynamic";
export async function GET(_req:Request,{params}:{params:Promise<{uploadId:string}>}) {
  const auth=await requireCrmRoute();
  if(!auth.ok)return auth.response;
  if(auth.area!=="admin")return NextResponse.json({error:"Sem permissão."},{status:403});
  const {uploadId}=await params;
  if(!z.string().uuid().safeParse(uploadId).success)return NextResponse.json({error:"Ficheiro inválido."},{status:400});
  const {data,error}=await (auth.supabase as any).from("onboarding_uploads").select("file_path").eq("id",uploadId).maybeSingle();
  if(error||!data)return NextResponse.json({error:"Ficheiro não encontrado."},{status:404});
  const {data:link,error:linkError}=await auth.supabase.storage.from("onboarding").createSignedUrl(data.file_path,60,{download:true});
  if(linkError||!link?.signedUrl)return NextResponse.json({error:"Não foi possível descarregar."},{status:404});
  return NextResponse.redirect(link.signedUrl,{status:303,headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
}
