import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { authorizePedagogicalOperation } from "@/lib/escola/disciplinas";
import { resolveAcademicYearScope, AcademicYearContextError } from "@/lib/academic-year/context";
import { readVerifiedAcademicTrimesters } from "@/lib/academico/read-verified-academic-trimesters";
import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read";

export const dynamic="force-dynamic";
export const revalidate=0;
const roles=["admin_financeiro","admin","admin_escola","diretor","secretaria","admin_secretaria","admin_secretario","staff_admin"] as const;
const schema=z.object({school:z.string().uuid(),period:z.string().uuid().optional(),year:z.string().uuid().optional(),q:z.string().trim().max(100).default(""),state:z.enum(["todos","concluida","por_concluir","notas_pendentes","sem_alunos","indisponivel"]).default("todos"),page:z.coerce.number().int().min(1).max(2001).default(1)});
const respond=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
export async function GET(req:Request){
 try {
  const parsed=schema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if(!parsed.success)return respond({ok:false,error:"Filtros inválidos."},400);
  const args=parsed.data;
  const db=await supabaseServerTyped<any>();
  const {data:auth}=await db.auth.getUser();
  if(!auth.user)return respond({ok:false,error:"Não autenticado."},401);
  const school=await resolveEscolaIdForUser(db,auth.user.id,args.school);
  if(school!==args.school)return respond({ok:false,error:"Escola não autorizada."},403);
  const authz=await authorizePedagogicalOperation(db,school,auth.user.id,"grades.read",roles);
  if(!authz.allowed)return respond({ok:false,error:"Sem permissão."},403);
  const year=await resolveAcademicYearScope(db,{escolaId:school,requestedAcademicYearId:args.year});
  const periods=await readVerifiedAcademicTrimesters(db,{escolaId:school,anoLetivoId:year.id,yearBase:year.ano});
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const period=args.period?periods.find(p=>p.id===args.period):[...periods].reverse().find(p=>p.data_inicio!==null&&p.data_inicio<=today)??periods[0];
  if(!period)return respond({ok:false,error:"Seleccione um trimestre válido."},409);
  const {data,error}=await db.rpc("school_grade_progress_v1",{p_school:school,p_year:year.id,p_period:period.id,p_q:args.q,p_state:args.state,p_offset:(args.page-1)*50}).abortSignal(req.signal);
  if(error||!data?.ok||data.trimestre!==period.numero||data.ano!==year.ano||!Array.isArray(data.items)||data.items.length>50||!Number.isSafeInteger(data.total))return respond({ok:false,error:"Não foi possível confirmar o acompanhamento das notas."},error?.code==="42501"?403:503);
  return respond({...data,escolaId:school,anoLetivoId:year.id,periodoId:period.id,prazo_efectivo_em:period.prazo_efectivo_em??null,periodos:periods.map(p=>({id:p.id,numero:p.numero,prazo_efectivo_em:p.prazo_efectivo_em??null})),page:args.page});
 }catch(cause){
  if(cause instanceof AcademicYearContextError)return respond({ok:false,error:cause.message},cause.status);
  if(cause instanceof CanonicalPeriodReadError)return respond({ok:false,error:"Calendário lectivo por reconciliar."},409);
  return respond({ok:false,error:"Acompanhamento das notas indisponível."},503);
 }
}
