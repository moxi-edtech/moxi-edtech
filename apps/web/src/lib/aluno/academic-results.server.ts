import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeClassificacoesRows } from "@/lib/aluno/boletimNotas";

export type AcademicEnrollment = {id:string;turmaId:string;year:number};
export class AcademicResultsReadError extends Error {
 constructor(readonly status:number){super("Resultados académicos indisponíveis.");}
}
const MAX_SUBJECT_ROWS=300;
const MAX_EXAMS=200;
const PAGE_SIZE=50;
const fail=(error?:{code?:string}|null):never=>{throw new AcademicResultsReadError(error?.code==="42501"?403:503);};

/** Input enrollment must come from the private, actor-bound dossier projection.
 * All reads use the caller's session; SQL policies remain authoritative.
 * The new reader mode is also the deployment gate: no fallback to class rosters. */
export async function loadAcademicResults(db:SupabaseClient,scope:{schoolId:string;studentId:string;enrollment:AcademicEnrollment;page:number;term:number|null}){
 const {schoolId,studentId,enrollment,page,term}=scope;
 if(!Number.isInteger(page)||page<1||page>1000||!(term===null||[1,2,3].includes(term)))throw new AcademicResultsReadError(400);
 const filters={turma:enrollment.turmaId,matricula:enrollment.id,offset:(page-1)*PAGE_SIZE,limit:PAGE_SIZE,...(term===null?{}:{term})};
 const grades=await db.rpc("klasse_pedagogical_grade_read_v1",{p_school:schoolId,p_mode:"student",p_filters:filters});
 if(grades.error)fail(grades.error);
 if(!grades.data||!Array.isArray(grades.data.items)||grades.data.items.length>PAGE_SIZE||typeof grades.data.hasMore!=="boolean"
 ||grades.data.items.some((r:any)=>r.matricula_id!==enrollment.id||r.turma_id!==enrollment.turmaId||typeof r.disciplina_id!=="string"||typeof r.key!=="string"))fail();
 // Every additional query is constrained to the same authorized enrollment and year.
 // The projection may lag recent grade launches; do not calculate replacement grades.
 const year=await db.from("anos_letivos").select("id").eq("escola_id",schoolId).eq("ano",enrollment.year).maybeSingle();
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
    .select("id,nota,estado,disciplina:turma_disciplinas!inner(turma_id,escola_id,matriz:curso_matriz!inner(escola_id,disciplina:disciplinas_catalogo!inner(nome,escola_id))),sessao:exame_sessoes!inner(id,escola_id,ano_letivo_id,tipo,modalidade),componente:exame_componentes!inner(escola_id,exame_sessao_id,codigo,nota_max)")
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
 return {matriculaId:enrollment.id,year:enrollment.year,page,term,hasMore:grades.data.hasMore,
  notas:grades.data.items.map((r:any)=>({id:r.key,disciplina_id:r.disciplina_id,disciplina:r.disciplina,avaliacao:r.avaliacao_nome,tipo:r.avaliacao_tipo,trimestre:r.trimestre,valor:r.valor,nota_max:r.nota_max,is_isento:r.is_isento})),
  classificacoes:classifications,exames:examRows,oficial:official};
}
