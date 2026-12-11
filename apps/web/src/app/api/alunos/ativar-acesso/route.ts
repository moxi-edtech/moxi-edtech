import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { verifyActivationToken } from "@/lib/activationLink";
import { provisionStudentAccess } from "@/lib/student-integrity/provision-access";
import { z } from "zod";

const bodySchema=z.object({token:z.string().min(1).max(4096),password:z.string().min(8).max(72).regex(/[A-Z]/).regex(/[a-z]/).regex(/\d/).regex(/[^A-Za-z0-9]/)});
const uuid=z.string().uuid();
const response=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"}});
export async function POST(req: Request) {
  const body=bodySchema.safeParse(await req.json().catch(()=>null));
  if(!body.success || Buffer.byteLength(body.data.password,"utf8")>72) return response({ok:false,error:"Informe um convite válido e uma senha forte."},400);
  const context=verifyActivationToken(body.data.token);
  const invalid=()=>response({ok:false,error:"Convite inválido, expirado ou utilizado. Solicite um novo à Secretaria."},403);
  if(!context || context.purpose!=="student_invitation" || !uuid.safeParse(context.escola_id).success || !uuid.safeParse(context.aluno_id).success || !uuid.safeParse(context.delivery_id).success) return invalid();
  try {
    const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
    if(!url||!key) throw new Error("STUDENT_AUTH_CONFIG_UNAVAILABLE");
    const admin=createClient(url,key,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
    const {error}=await admin.rpc("consume_student_access_invitation_v1",{p_escola_id:context.escola_id,p_aluno_id:context.aluno_id,p_delivery_id:context.delivery_id,p_token_hash:createHash("sha256").update(body.data.token).digest("hex")});
    if(error) return invalid();
    const result=await provisionStudentAccess(admin,context.escola_id,context.aluno_id!,false,undefined,body.data.password);
    if(!result.created) return invalid();
    return response({ok:true,login:result.login,created:true});
  } catch {
    console.error("[student-access] public invitation activation failed");
    return response({ok:false,error:"Não foi possível activar. Solicite um novo convite ou contacte a Secretaria."},500);
  }
}
