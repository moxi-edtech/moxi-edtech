import { NextResponse } from "next/server";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";

export const dynamic="force-dynamic";
export const revalidate=0;
const headers={"Cache-Control":"private, no-store"};
const schoolSchema=z.string().uuid();
const applySchema=z.object({
  escolaId:schoolSchema,anoLetivoId:schoolSchema,
  reason:z.string().trim().min(10).max(500),
  expectedTurmas:z.number().int().min(0).max(100),
  expectedMatriculas:z.number().int().min(0).max(100),
}).strict().refine(v=>v.expectedTurmas+v.expectedMatriculas>=1&&v.expectedTurmas+v.expectedMatriculas<=100);
function reply(data:unknown,status=200){return NextResponse.json(data,{status,headers});}
async function execute(auth:Extract<Awaited<ReturnType<typeof requireSuperAdminRoute>>,{ok:true}>,args:Record<string,unknown>){
  const {data,error}=await (auth.supabase as unknown as SupabaseClient).rpc("klasse_admin_academic_integrity_v1",args);
  if(error||!data?.ok){
    if(error)console.error("[academic support]",error.code);
    const status=error?.code==="42501"?403:error?.code==="22023"?422:(error?.code==="PT409"||error?.code==="40001")?409:503;
    return reply({ok:false,error:status===403?"Acesso restrito ao Super Admin.":status===422?"Confirme a escola, o ano activo e os dados da operação.":status===409?"Os registos mudaram. Consulte novamente antes de reparar.":"Diagnóstico indisponível."},status);
  }
  return reply(data);
}
export async function GET(req:Request){
  const auth=await requireSuperAdminRoute();if(!auth.ok)return auth.response;
  const parsed=schoolSchema.safeParse(new URL(req.url).searchParams.get("escolaId"));
  if(!parsed.success)return reply({ok:false,error:"Seleccione uma escola."},400);
  return execute(auth,{p_escola_id:parsed.data,p_apply:false});
}
export async function POST(req:Request){
  const auth=await requireSuperAdminRoute();if(!auth.ok)return auth.response;
  const parsed=applySchema.safeParse(await req.json().catch(()=>null));
  if(!parsed.success)return reply({ok:false,error:"Confirme a escola, a previsão e a justificação."},400);
  const v=parsed.data;
  return execute(auth,{p_escola_id:v.escolaId,p_ano_letivo_id:v.anoLetivoId,p_apply:true,p_reason:v.reason,p_expected_turmas:v.expectedTurmas,p_expected_matriculas:v.expectedMatriculas});
}
