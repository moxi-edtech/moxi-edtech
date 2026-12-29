import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { authorizePedagogicalOperation } from "@/lib/escola/disciplinas";
import { resolveAcademicYearScope, AcademicYearContextError } from "@/lib/academic-year/context";
import { readVerifiedAcademicTrimesters } from "@/lib/academico/read-verified-academic-trimesters";
import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read";
import {
 aggregateTeacherGradeProgress,
 parseGradeProgressPage,
 GRADE_PROGRESS_PAGE_SIZE,
 GRADE_PROGRESS_TEACHER_MAX_TOTAL,
 GRADE_PROGRESS_TEACHER_PAGE_BATCH,
 type GradeProgressPage,
 type TeacherGradeProgress,
} from "@/lib/academico/grade-progress-teachers";

export const dynamic="force-dynamic";
export const revalidate=0;
const roles=["admin_financeiro","admin","admin_escola","diretor","secretaria","admin_secretaria","admin_secretario","staff_admin"] as const;
const schema=z.object({school:z.string().uuid(),period:z.string().uuid().optional(),year:z.string().uuid().optional(),q:z.string().trim().max(100).default(""),state:z.enum(["todos","concluida","por_concluir","notas_pendentes","sem_alunos","indisponivel"]).default("todos"),page:z.coerce.number().int().min(1).max(2001).default(1),aggregate:z.enum(["professores"]).optional()});
const respond=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
export async function GET(req:Request){
 try {
  const parsed=schema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if(!parsed.success)return respond({ok:false,error:"Filtros inválidos."},400);
  const args=parsed.data;
  // The per-teacher aggregate is exact only over the unfiltered reader;
  // combining it with search/state/page would silently change its meaning.
  if(args.aggregate&&(args.q!==""||args.state!=="todos"||args.page!==1))return respond({ok:false,error:"Filtros inválidos."},400);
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
  const base={escolaId:school,anoLetivoId:year.id,periodoId:period.id,prazo_efectivo_em:period.prazo_efectivo_em??null,periodos:periods.map(p=>({id:p.id,numero:p.numero,prazo_efectivo_em:p.prazo_efectivo_em??null}))};
  const readPage=async(offset:number)=>{
   const {data,error}=await db.rpc("school_grade_progress_v1",{p_school:school,p_year:year.id,p_period:period.id,p_q:args.aggregate?"":args.q,p_state:args.aggregate?"todos":args.state,p_offset:offset}).abortSignal(req.signal);
   // Code only, no identifiers: a silent 503 here hid an 8s statement
   // timeout in production (2026-12-20) behind the generic panel message.
   if(error)console.error("school_grade_progress_v1 failed",{code:error.code??null,offset});
   return {data,error};
  };
  if(!args.aggregate){
   const {data,error}=await readPage((args.page-1)*GRADE_PROGRESS_PAGE_SIZE);
   if(error||!data?.ok||data.trimestre!==period.numero||data.ano!==year.ano||!Array.isArray(data.items)||data.items.length>GRADE_PROGRESS_PAGE_SIZE||!Number.isSafeInteger(data.total))return respond({ok:false,error:"Não foi possível confirmar o acompanhamento das notas."},error?.code==="42501"?403:503);
   return respond({...data,...base,page:args.page});
  }
  // Exact per-teacher aggregate: read every page of the canonical reader up
  // to its exact total (each page re-runs the RPC; bounded batches), then
  // aggregate server-side. Any divergence between pages is an honest 503,
  // never a partial list presented as complete.
  const first=await readPage(0);
  if(first.error)return respond({ok:false,error:"Não foi possível confirmar o acompanhamento das notas."},first.error.code==="42501"?403:503);
  const firstPage=parseGradeProgressPage(first.data);
  if(!firstPage||firstPage.trimestre!==period.numero||firstPage.ano!==year.ano)return respond({ok:false,error:"Não foi possível confirmar o acompanhamento das notas."},503);
  if(firstPage.total>GRADE_PROGRESS_TEACHER_MAX_TOTAL)return respond({ok:false,code:"GRADE_PROGRESS_TEACHER_AGGREGATE_TOO_LARGE",error:"Há pautas a mais neste trimestre para listar por professor de uma vez. Consulte por turma e disciplina."},503);
  const pages:GradeProgressPage[]=[firstPage];
  const pageCount=Math.max(1,Math.ceil(firstPage.total/GRADE_PROGRESS_PAGE_SIZE));
  for(let start=1;start<pageCount;start+=GRADE_PROGRESS_TEACHER_PAGE_BATCH){
   const offsets=Array.from({length:Math.min(GRADE_PROGRESS_TEACHER_PAGE_BATCH,pageCount-start)},(_,i)=>(start+i)*GRADE_PROGRESS_PAGE_SIZE);
   const batch=await Promise.all(offsets.map(readPage));
   for(const {data,error} of batch){
    if(error)return respond({ok:false,error:"Não foi possível confirmar o acompanhamento das notas."},error.code==="42501"?403:503);
    const page=parseGradeProgressPage(data);
    if(!page)return respond({ok:false,error:"Não foi possível confirmar o acompanhamento das notas."},503);
    pages.push(page);
   }
  }
  const result=aggregateTeacherGradeProgress(pages,{trimestre:period.numero,ano:year.ano});
  if(!result.ok)return respond({ok:false,code:"GRADE_PROGRESS_TEACHER_AGGREGATE_INCONSISTENT",error:"Os dados das pautas mudaram durante a consulta. Actualize para ver a lista por professor."},503);
  const aggregate=result.aggregate;
  // "Ver situação do professor" needs professores.profile_id (the profile
  // id the situation route resolves), never professor_id itself. Only
  // callers who may open that situation (teachers.read) receive the mapping;
  // a teacher without an account simply has no profile_id.
  const profileByProfessor=await readTeacherProfileIds(db,school,auth.user.id,[
   ...aggregate.terminaram,...aggregate.faltam,...aggregate.sem_pautas_accionaveis,
  ]);
  const withProfile=(teacher:TeacherGradeProgress)=>({...teacher,profile_id:teacher.professor_id?profileByProfessor.get(teacher.professor_id)??null:null});
  return respond({ok:true,...base,trimestre:period.numero,ano:year.ano,total:aggregate.total,summary:aggregate.summary,aggregate:"professores",notas:aggregate.notas,professores_resumo:aggregate.professores,professores:{
   terminaram:aggregate.terminaram.map(withProfile),
   faltam:aggregate.faltam.map(withProfile),
   sem_pautas_accionaveis:aggregate.sem_pautas_accionaveis.map(withProfile),
   sem_professor:aggregate.sem_professor?withProfile(aggregate.sem_professor):null,
  }});
 }catch(cause){
  if(cause instanceof AcademicYearContextError)return respond({ok:false,error:cause.message},cause.status);
  if(cause instanceof CanonicalPeriodReadError)return respond({ok:false,error:"Calendário lectivo por reconciliar."},409);
  return respond({ok:false,error:"Acompanhamento das notas indisponível."},503);
 }
}

// Canonical inverse mapping professores.id -> professores.profile_id, same
// school, exact rows only. Any failure omits the mapping (the aggregate
// stays exact; the situation action simply does not appear).
async function readTeacherProfileIds(db:any,school:string,userId:string,teachers:TeacherGradeProgress[]):Promise<Map<string,string>>{
 const ids=[...new Set(teachers.map(t=>t.professor_id).filter((id):id is string=>Boolean(id)))];
 const map=new Map<string,string>();
 if(!ids.length)return map;
 try{
  const authz=await authorizePedagogicalOperation(db,school,userId,"teachers.read",roles);
  if(!authz.allowed)return map;
  for(let start=0;start<ids.length;start+=200){
   const chunk=ids.slice(start,start+200);
   const {data,error}=await db.from("professores").select("id,profile_id").eq("escola_id",school).in("id",chunk);
   if(error||!Array.isArray(data))return new Map();
   for(const row of data){
    if(!chunk.includes(row.id))return new Map();
    if(typeof row.profile_id==="string"&&row.profile_id){
     if(map.has(row.id)&&map.get(row.id)!==row.profile_id)return new Map();
     map.set(row.id,row.profile_id);
    }
   }
  }
  return map;
 }catch{
  return new Map();
 }
}
