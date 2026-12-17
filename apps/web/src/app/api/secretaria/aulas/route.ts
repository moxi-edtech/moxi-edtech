import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { authorizePedagogicalOperation } from "@/lib/escola/disciplinas";
import { resolveAcademicYearScope, AcademicYearContextError } from "@/lib/academic-year/context";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const ROLES = ["secretaria","admin_secretaria","admin_secretario","admin_financeiro","admin_escola","admin","staff_admin","diretor"] as const;
const json = (payload: unknown, status = 200) => NextResponse.json(payload,{status,headers:{"Cache-Control":"private, no-store"}});
const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(day=>Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day);

export async function GET(req: Request) {
  try {
    const supabase = await supabaseServerTyped<any>();
    const {data:auth}=await supabase.auth.getUser();
    if (!auth.user) return json({ok:false,error:"Não autenticado"},401);
    const params=new URL(req.url).searchParams;
    const school=params.get("school")??params.get("escola_id");
    if(params.has("school")&&params.has("escola_id")&&params.get("school")!==params.get("escola_id"))return json({ok:false,error:"Escola não autorizada"},403);
    const escolaId=await resolveEscolaIdForUser(supabase,auth.user.id,school);
    if (!escolaId || (school && school!==escolaId)) return json({ok:false,error:"Escola não autorizada"},403);
    const authz=await authorizePedagogicalOperation(supabase,escolaId,auth.user.id,"attendance.read",ROLES);
    if (!authz.allowed) return json({ok:false,error:"Sem permissão"},403);
    const day=daySchema.safeParse(params.get("data")??new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()));
    if (!day.success) return json({ok:false,error:"Data inválida"},400);
    const year=await resolveAcademicYearScope(supabase,{escolaId,requestedAcademicYearId:params.get("ano_letivo_id")});
    const detailId=params.get("aula_id");
    if(detailId&&!z.string().uuid().safeParse(detailId).success)return json({ok:false,error:"Aula inválida"},400);
    const {data,error}=await supabase.rpc("school_daily_execution_v1",{p_school:escolaId,p_year:year.id,p_day:day.data,p_summary_only:params.get("summary")==="1",p_detail_aula:detailId}).abortSignal(req.signal);
    if (error || !data?.ok || (detailId ? data.detail?.aula_id!==detailId : !Array.isArray(data.items))) return json({ok:false,error:"Não foi possível confirmar os dados do acompanhamento diário."},error?.code==="42501"?403:503);
    if(detailId)return json({...data,escolaId,anoLetivoId:year.id});
    const status=params.get("status");
    return json({...data,escolaId,anoLetivoId:year.id,items:params.get("summary")==="1"?[]:status?data.items.filter((row:{status:string})=>row.status===status):data.items});
  } catch(cause) {
    if (cause instanceof AcademicYearContextError) return json({ok:false,error:cause.message},cause.status);
    return json({ok:false,error:"Acompanhamento diário indisponível."},503);
  }
}
