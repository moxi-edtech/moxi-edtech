import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readK12SchoolAuthority } from "@/lib/auth/k12-school-authority";
import type { Database } from "~types/supabase";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { normalizeClassificacoesRows } from "@/lib/aluno/boletimNotas";

export type AcademicEnrollment = {id:string;turmaId:string;year:number};
export class AcademicResultsReadError extends Error {
 constructor(readonly status:number){super("Resultados académicos indisponíveis.");}
}
const STAFF_GRADE_ROLES=new Set(["admin","admin_escola","staff_admin","diretor","secretaria","admin_secretaria","admin_secretario","admin_financeiro","secretaria_financeiro"]);
export type AcademicResultsAccess="pedagogical"|"staff";
export async function readAcademicResultsAccess(db:SupabaseClient,schoolId:string,actor:string):Promise<AcademicResultsAccess|null>{
 const {data:auth,error}=await db.auth.getUser();
 if(error||auth.user?.id!==actor)return null;
 // Staff reads use the same live membership context as the Secretaria portal.
 // Require an exact school membership, not an inferred role or global override.
 const membership=await readK12SchoolAuthority(db as SupabaseClient<Database>,actor,schoolId,[...STAFF_GRADE_ROLES]);
 if(!membership||membership.globalActor)return null;
 if(membership.papel==="diretor_pedagogico"){
  const authority=await readInstitutionalAuthority(db,schoolId,actor);
  return process.env.KLASSE_INSTITUTIONAL_PORTAL==="true"&&authority?.membershipRole==="diretor_pedagogico"&&authority.capabilities.includes("students.read")&&authority.capabilities.includes("grades.read")?"pedagogical":null;
 }
 return membership.roleAllowed===true&&membership.papel!==null&&STAFF_GRADE_ROLES.has(membership.papel)?"staff":null;
}
/** Existing staff read boundary, with exact RLS-visible enrollment and canonical class/session. */
export async function resolveStaffAcademicEnrollment(db:SupabaseClient,schoolId:string,studentId:string,matriculaId:string,selectedYear:number|null){
 const {data,error}=await db.from("matriculas")
 .select("id,turma_id,ano_letivo,session_id,turma:turmas!matriculas_turma_id_fkey!inner(id,escola_id,ano_letivo,ano_letivo_id,session_id)")
 .eq("id",matriculaId).eq("escola_id",schoolId).eq("aluno_id",studentId)
 .eq("turma.escola_id",schoolId).maybeSingle();
 if(error)fail(error);
 if(!data)return null;
 const r=data as any;
 if(!r.turma_id||!r.session_id||!Number.isInteger(r.ano_letivo)||r.turma?.id!==r.turma_id||r.turma?.session_id!==r.session_id||r.turma?.ano_letivo_id!==r.session_id||r.turma?.ano_letivo!==r.ano_letivo)fail();
 if(selectedYear!==null&&r.ano_letivo!==selectedYear)return null;
 const year=await db.from("anos_letivos").select("id,ano").eq("escola_id",schoolId).eq("id",r.session_id).eq("ano",r.ano_letivo).maybeSingle();
 if(year.error)fail(year.error);
 if(!year.data||year.data.id!==r.session_id||year.data.ano!==r.ano_letivo)fail();
 return {id:r.id,turmaId:r.turma_id,year:r.ano_letivo};
}
const MAX_SUBJECT_ROWS=300;
const MAX_EXAMS=200;
const PAGE_SIZE=50;
function fail(error?:{code?:string}|null):never {throw new AcademicResultsReadError(error?.code==="42501"?403:503);}

/** Input enrollment must come from the private DP projection or the exact staff RLS reader.
 * All reads use the caller's session; SQL policies remain authoritative.
 * The new reader mode is also the deployment gate: no fallback to class rosters. */
export async function loadAcademicResults(db:SupabaseClient,scope:{schoolId:string;studentId:string;enrollment:AcademicEnrollment;page:number;term:number|null;access?:AcademicResultsAccess;includeGradeEntryScope?:boolean}){
 const {schoolId,studentId,enrollment,page,term}=scope;
 if(!Number.isInteger(page)||page<1||page>1000||!(term===null||[1,2,3].includes(term)))throw new AcademicResultsReadError(400);
 const filters={turma:enrollment.turmaId,matricula:enrollment.id,offset:(page-1)*PAGE_SIZE,limit:PAGE_SIZE,...(term===null?{}:{term})};
 let grades:{data:any;error:any};
 if(scope.access==="staff"){
  let q=db.from("notas").select("id,matricula_id,valor,is_isento,avaliacao:avaliacoes!inner(id,escola_id,nome,tipo,trimestre,nota_max,ano_letivo,td:turma_disciplinas!inner(escola_id,turma_id,matriz:curso_matriz!inner(escola_id,disciplina_id,disciplina:disciplinas_catalogo!curso_matriz_disciplina_id_fkey(nome,escola_id))))")
    .eq("escola_id",schoolId).eq("matricula_id",enrollment.id).eq("avaliacao.escola_id",schoolId).eq("avaliacao.ano_letivo",enrollment.year)
    .eq("avaliacao.td.escola_id",schoolId).eq("avaliacao.td.turma_id",enrollment.turmaId).eq("avaliacao.td.matriz.escola_id",schoolId);
  if(term!==null)q=q.eq("avaliacao.trimestre",term);
  const r=await q.order("created_at",{ascending:false}).order("id").range(filters.offset,filters.offset+PAGE_SIZE);
  if(r.error)fail(r.error);
  if(!Array.isArray(r.data)||r.data.length>PAGE_SIZE+1)fail();
  grades={error:null,data:{hasMore:r.data.length>PAGE_SIZE,items:r.data.slice(0,PAGE_SIZE).map((n:any)=>({
   key:n.id,matricula_id:n.matricula_id,turma_id:n.avaliacao?.td?.turma_id,disciplina_id:n.avaliacao?.td?.matriz?.disciplina_id,
   disciplina:n.avaliacao?.td?.matriz?.disciplina?.escola_id===schoolId?n.avaliacao.td.matriz.disciplina.nome:null,avaliacao_nome:n.avaliacao?.nome,avaliacao_tipo:n.avaliacao?.tipo,
   trimestre:n.avaliacao?.trimestre,valor:n.valor,nota_max:n.avaliacao?.nota_max,is_isento:n.is_isento
  }))}};
 }else grades=await db.rpc("klasse_pedagogical_grade_read_v1",{p_school:schoolId,p_mode:"student",p_filters:filters});
 if(grades.error)fail(grades.error);
 if(!grades.data||!Array.isArray(grades.data.items)||grades.data.items.length>PAGE_SIZE||typeof grades.data.hasMore!=="boolean"
 ||grades.data.items.some((r:any)=>r.matricula_id!==enrollment.id||r.turma_id!==enrollment.turmaId||typeof r.disciplina_id!=="string"||typeof r.key!=="string"))fail();
 // Every additional query is constrained to the same authorized enrollment and year.
 // The projection may lag recent grade launches; do not calculate replacement grades.
 const year=await db.from("anos_letivos").select("id,ativo,arquivado_em").eq("escola_id",schoolId).eq("ano",enrollment.year).maybeSingle();
 if(year.error||!year.data)fail(year.error);
 const yearId=year.data.id;
 const [terms,annual,exams]=await Promise.all([
   db.from("vw_boletim_por_matricula")
    .select("disciplina_id,disciplina_nome,trimestre,nota_final,status,has_missing,needs_config,total_notas")
    .eq("escola_id",schoolId).eq("aluno_id",studentId).eq("matricula_id",enrollment.id)
    .eq("turma_id",enrollment.turmaId).eq("ano_letivo",enrollment.year)
    .order("disciplina_id").order("trimestre").limit(MAX_SUBJECT_ROWS+1),
   db.from("historico_anos").select("id,resultado_final,media_geral,status_final,data_fechamento")
    .eq("escola_id",schoolId).eq("aluno_id",studentId).eq("matricula_id",enrollment.id)
    .eq("turma_id",enrollment.turmaId).eq("ano_letivo_id",yearId).eq("ano_letivo",enrollment.year)
    .eq("snapshot_status","fechado").maybeSingle(),
   db.from("exame_resultados")
    .select("id,nota,estado,disciplina:turma_disciplinas!inner(turma_id,escola_id,matriz:curso_matriz!inner(escola_id,disciplina:disciplinas_catalogo!curso_matriz_disciplina_id_fkey!inner(nome,escola_id))),sessao:exame_sessoes!inner(id,escola_id,ano_letivo_id,tipo,modalidade),componente:exame_componentes!inner(escola_id,exame_sessao_id,codigo,nota_max)")
    .eq("escola_id",schoolId).eq("aluno_id",studentId).eq("matricula_id",enrollment.id)
    .eq("sessao.escola_id",schoolId).eq("sessao.ano_letivo_id",yearId)
    .eq("disciplina.escola_id",schoolId).eq("disciplina.turma_id",enrollment.turmaId)
    .eq("disciplina.matriz.escola_id",schoolId).eq("disciplina.matriz.disciplina.escola_id",schoolId)
    .eq("componente.escola_id",schoolId).is("dependencia_id",null).eq("alvo_pap",false)
    .in("estado",["submetido","validado"]).order("id").limit(MAX_EXAMS+1),
 ]);
 if(terms.error||annual.error||exams.error)fail(terms.error??annual.error??exams.error);
 if(!terms.data||!exams.data||terms.data.length>MAX_SUBJECT_ROWS||exams.data.length>MAX_EXAMS)fail();
 const names=new Map<string,string|null>();
 for(const row of terms.data)names.set(row.disciplina_id,row.disciplina_nome);
 const classifications=normalizeClassificacoesRows(terms.data).map(row=>({
  disciplina_id:row.id,disciplina_nome:names.get(row.id)??null,trimestres:row.classificacoes,
 }));
 let official:null|{resultado:string|null;media:number|null;data_fechamento:string|null;disciplinas:{id:string;disciplina_id:string|null;disciplina_nome:string|null;nota_final:number|null;resultado:string|null}[]}=null;
 if(annual.data){
  const history=await db.from("historico_disciplinas").select("id,disciplina_id,disciplina_nome,nota_final,media_final,status_final,resultado")
   .eq("historico_ano_id",annual.data.id).order("disciplina_nome").order("id").limit(MAX_SUBJECT_ROWS+1);
  if(history.error||!history.data||history.data.length>MAX_SUBJECT_ROWS)fail(history.error);
  official={resultado:annual.data.resultado_final??annual.data.status_final??null,media:annual.data.media_geral??null,data_fechamento:annual.data.data_fechamento??null,
   disciplinas:history.data.map(r=>({id:r.id,disciplina_id:r.disciplina_id,disciplina_nome:r.disciplina_nome,nota_final:r.nota_final??r.media_final??null,resultado:r.status_final??r.resultado??null}))};
 }
 const examRows=exams.data.map((r:any)=>{
  if(!r.sessao?.id||r.componente?.exame_sessao_id!==r.sessao.id)fail();
  return {id:r.id,disciplina:r.disciplina?.matriz?.disciplina?.nome??null,tipo:r.sessao.tipo,modalidade:r.sessao.modalidade,componente:r.componente.codigo,nota:r.nota,nota_max:r.componente.nota_max,estado:r.estado};
 });
 const individual=scope.includeGradeEntryScope&&scope.access!=="staff"&&year.data.ativo===true&&year.data.arquivado_em===null
   ? {schoolId,yearId,turmaId:enrollment.turmaId,alunoId:studentId,matriculaId:enrollment.id}:null;
 return {matriculaId:enrollment.id,year:enrollment.year,page,term,hasMore:grades.data.hasMore,individual,
  notas:grades.data.items.map((r:any)=>({id:r.key,disciplina_id:r.disciplina_id,disciplina:r.disciplina,avaliacao:r.avaliacao_nome,tipo:r.avaliacao_tipo,trimestre:r.trimestre,valor:r.valor,nota_max:r.nota_max,is_isento:r.is_isento})),
  classificacoes:classifications,exames:examRows,oficial:official};
}
