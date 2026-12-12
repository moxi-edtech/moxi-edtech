import "server-only";
import { readInstitutionalAuthority, hasLiveGlobalSchoolAccess } from "@/lib/institutional-access/authority.server";
import { FechamentoExecutionError } from "./fechamento-execution-contract";

type Enrollment = {id:string;aluno_id:string;turma_id:string;status:string;session_id:string;ano_letivo:number};
/** Same minimum projection for the canonical preflight and annual orchestrator.
 * Personal/financial columns never enter the closing workflow. */
export async function readClosureEnrollments(db:any,scope:{escolaId:string;anoLetivoId:string;turmaIds?:string[]}):Promise<Enrollment[]> {
 const a=await readInstitutionalAuthority(db,scope.escolaId);
 if(!a){
  const {data:{user}}=await db.auth.getUser();
  if(!user||!await hasLiveGlobalSchoolAccess(db,scope.escolaId,user.id))throw new FechamentoExecutionError("Sessão sem autoridade académica.");
 }
 const pedagogical=a?.membershipRole==="diretor_pedagogico";
 if(pedagogical&&(process.env.KLASSE_INSTITUTIONAL_PORTAL!=="true"||!a.capabilities.includes("academic.close")))
  throw new FechamentoExecutionError("Sem competência para o fecho académico.");
 const rows:Enrollment[]=[];const seen=new Set<string>();
 for(let offset=0;offset<=100000;offset+=50){
  let result;
  if(pedagogical){
   result=await db.rpc("klasse_pedagogical_closure_enrollments_v1",{p_school:scope.escolaId,p_year:scope.anoLetivoId,p_turmas:scope.turmaIds??[],p_offset:offset,p_limit:50});
  }else{
   let query=db.from("matriculas").select("id,aluno_id,turma_id,status,session_id,ano_letivo")
    .eq("escola_id",scope.escolaId).eq("session_id",scope.anoLetivoId);
   if(scope.turmaIds?.length)query=query.in("turma_id",scope.turmaIds);
   result=await query.order("id",{ascending:true}).range(offset,offset+49);
  }
  if(result.error||!Array.isArray(result.data)||result.data.length>50)
   throw new FechamentoExecutionError("Não foi possível confirmar todas as matrículas do fecho.");
  for(const row of result.data){
   if(!row||typeof row.id!=="string"||seen.has(row.id)||row.session_id!==scope.anoLetivoId||
    typeof row.aluno_id!=="string"||typeof row.turma_id!=="string"||typeof row.status!=="string"||
    (scope.turmaIds?.length&&!scope.turmaIds.includes(row.turma_id)))
    throw new FechamentoExecutionError("A leitura das matrículas devolveu um âmbito inconsistente.");
   seen.add(row.id);rows.push({id:row.id,aluno_id:row.aluno_id,turma_id:row.turma_id,status:row.status,session_id:row.session_id,ano_letivo:row.ano_letivo});
  }
  if(result.data.length<50)return rows;
 }
 throw new FechamentoExecutionError("O âmbito excede o limite de matrículas por fecho.");
}
