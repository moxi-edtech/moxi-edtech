import {NextResponse} from "next/server";
import {z} from "zod";
import {supabaseServerTyped} from "@/lib/supabaseServer";
import {resolveEscolaIdForUser} from "@/lib/tenant/resolveEscolaIdForUser";
import {authorizePedagogicalOperation} from "@/lib/escola/disciplinas";
import {resolveAcademicYearScope} from "@/lib/academic-year/context";
import {readVerifiedAcademicTrimesters} from "@/lib/academico/read-verified-academic-trimesters";
import {readTeacherAssignments} from "@/lib/professor/read-teacher-assignments";

export const dynamic="force-dynamic";
export const revalidate=0;
const roles=["admin_financeiro","admin","admin_escola","diretor","secretaria","admin_secretaria","admin_secretario","staff_admin"] as const;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const uuid=z.string().uuid();
export async function GET(req:Request,{params}:{params:Promise<{id:string;profileId:string}>}){
 try{
  const {id:school,profileId}=await params;
  const query=new URL(req.url).searchParams;
  const periodParam=query.get("period");
  const requestedYear=query.get("year");
  if(!uuid.safeParse(school).success||!uuid.safeParse(profileId).success||(periodParam&&!uuid.safeParse(periodParam).success)||(requestedYear&&!uuid.safeParse(requestedYear).success))return json({ok:false,error:"Contexto inválido."},400);
  const db=await supabaseServerTyped<any>();
  const {data:auth}=await db.auth.getUser();
  if(!auth.user)return json({ok:false,error:"Não autenticado."},401);
  if(await resolveEscolaIdForUser(db,auth.user.id,school)!==school)return json({ok:false,error:"Escola não autorizada."},403);
  const permission=(cap:Parameters<typeof authorizePedagogicalOperation>[3])=>authorizePedagogicalOperation(db,school,auth.user.id,cap,roles);
  const teacherAuth=await permission("teachers.read");
  if(!teacherAuth.allowed)return json({ok:false,error:"Sem permissão."},403);
  const year=await resolveAcademicYearScope(db,{escolaId:school,requestedAcademicYearId:requestedYear});
  const assignments=await readTeacherAssignments(db,profileId,{escolaId:school,anoLetivoId:year.id});
  if(!assignments.professorId)return json({ok:false,error:"Vínculo docente indisponível."},404);
  const professor=assignments.professorId;
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const [attendance,grades,lessons,reopening]=await Promise.all([permission("attendance.read"),permission("grades.read"),permission("lessons.review"),permission("grades.reopen")]);
  const periods=await readVerifiedAcademicTrimesters(db,{escolaId:school,anoLetivoId:year.id,yearBase:year.ano}).catch(()=>null);
  const period=periodParam?periods?.find(p=>p.id===periodParam):[...(periods??[])].reverse().find(p=>p.data_inicio!==null&&p.data_inicio<=today)??periods?.[0];
  if(periodParam&&!period)return json({ok:false,error:"Trimestre indisponível."},409);
  const offeringIds=assignments.items.map(i=>i.turma_disciplina_id);
  // Same authorized readers as the dashboard; exact teacher before aggregation.
  const jobs=[
    attendance.allowed?db.rpc("school_daily_execution_v1",{p_school:school,p_year:year.id,p_day:today,p_summary_only:true,p_detail_aula:null,p_teacher:professor}).abortSignal(req.signal):Promise.resolve(null),
    grades.allowed&&period?db.rpc("school_grade_progress_v1",{p_school:school,p_year:year.id,p_period:period.id,p_q:"",p_state:"todos",p_offset:0,p_teacher:professor}).abortSignal(req.signal):Promise.resolve(null),
    (async()=>{
      if(!lessons.allowed||!period?.data_inicio||!period.data_fim)return null;
      // Submitted evidence only, on current canonical assignments. Never count
      // private teacher drafts as missing or infer a required plan per lesson.
      const statuses=["enviado","devolvido","aprovado","arquivado"] as const;
      if(!offeringIds.length)return Object.fromEntries(statuses.map(s=>[s,0]));
      const counts=await Promise.all(statuses.map(status=>db.from("planos_aula").select("id",{count:"exact",head:true}).eq("escola_id",school).eq("professor_id",professor).in("turma_disciplina_id",offeringIds).eq("status",status).gte("data",period.data_inicio!).lte("data",period.data_fim!).abortSignal(req.signal)));
      if(counts.some(x=>x.error||x.count===null))return null;
      return Object.fromEntries(statuses.map((s,i)=>[s,counts[i].count]));
    })(),
    (async()=>{
      if(!reopening.allowed||!period)return null;
      const now=new Date().toISOString();
      const counts=await Promise.all(["PENDENTE","APROVADO"].map(status=>db.from("excecoes_pauta").select("id",{count:"exact",head:true}).eq("escola_id",school).eq("ano_letivo_id",year.id).eq("user_id",profileId).eq("trimestre",period.numero).eq("status",status).gt("expira_em",now).abortSignal(req.signal)));
      return counts.some(x=>x.error||x.count===null)?null:{pendentes:counts[0].count,autorizadas:counts[1].count};
    })()
  ] as const;
  const [daily,grade,plans,reopens]=await Promise.allSettled(jobs);
  const dailyData=daily.status==="fulfilled"&&!daily.value?.error&&daily.value?.data?.ok?daily.value.data:null;
  const gradeData=grade.status==="fulfilled"&&!grade.value?.error&&grade.value?.data?.ok?grade.value.data:null;
  return json({ok:true,school,profileId,year:year.id,ano:year.ano,day:today,period:period?.id??null,periods:(periods??[]).map(p=>({id:p.id,numero:p.numero})),
    assignments:assignments.items.map(i=>({id:i.turma_disciplina_id,turmaId:i.turma.id,turma:i.turma.nome,disciplina:i.disciplina.nome})),
    daily:dailyData?{summary:dailyData.summary,schedule_available:dailyData.schedule_available,coverage_available:dailyData.coverage_available}:null,
    grades:gradeData?{summary:gradeData.summary,total:gradeData.total,items:gradeData.items.map((x:any)=>({id:x.id,turma:x.turma_nome,disciplina:x.disciplina_nome,estado:x.estado,missing:x.missing}))}:null,
    plans:plans.status==="fulfilled"?plans.value:null,reopening:reopens.status==="fulfilled"?reopens.value:null});
 }catch{return json({ok:false,error:"Situação operacional indisponível."},503);}
}
