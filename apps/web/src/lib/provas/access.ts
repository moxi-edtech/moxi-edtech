import "server-only";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
export const PROVA_REVIEW_ROLES=["admin","admin_escola","diretor","admin_secretaria","admin_secretario","staff_admin","admin_financeiro"];
const DISTRIBUTORS=[...PROVA_REVIEW_ROLES,"secretaria","secretaria_financeiro"];
const ROLES=[...DISTRIBUTORS,"professor","diretor_pedagogico"];
export const summaryColumns="id,autor_id,ano_letivo_id,curso_matriz_id,tipo_prova,apresentacao,titulo,classe,disciplina,ano_lectivo,trimestre,duracao,serie,data_realizacao,hora_inicio,estado,aprovado_em,versao,atualizado_em";
export const revisaoColumns="id,prova_id,estado,base_versao,revisao_versao,autor_id,tipo_prova,apresentacao,titulo,duracao,serie,conteudo,data_realizacao,hora_inicio,atualizado_em,submetida_em";
export const detailColumns="id,autor_id,ano_letivo_id,curso_matriz_id,tipo_prova,apresentacao,titulo,classe,disciplina,ano_lectivo,trimestre,duracao,serie,data_realizacao,hora_inicio,estado,aprovado_em,versao,atualizado_em,conteudo";
export async function provaAccess(requested:string){
 const db=await supabaseServerTyped<any>();
 const {data:{user}}=await db.auth.getUser();
 if(!user)return {ok:false as const,status:401};
 const escolaId=await resolveEscolaIdForUser(db,user.id,requested);
 if(!escolaId)return {ok:false as const,status:403};
 const {data,error}=await db.from("escola_users").select("papel").eq("escola_id",escolaId).eq("user_id",user.id).eq("tenant_type","k12").in("papel",ROLES).limit(20);
 if(error||!data?.length)return {ok:false as const,status:403};
 if(data.some((r:{papel:string})=>r.papel==="diretor_pedagogico")){
   if(process.env.KLASSE_INSTITUTIONAL_PORTAL!=="true")return {ok:false as const,status:403};
   const authority=await readInstitutionalAuthority(db,escolaId);
   if(authority?.membershipRole!=="diretor_pedagogico"||!authority.capabilities.includes("exams.review")||!authority.capabilities.includes("exams.approve"))return {ok:false as const,status:403};
   const author=authority.capabilities.includes("exams.author");
   const distribute=authority.capabilities.includes("exams.distribute");
   return {ok:true as const,db,escolaId,userId:user.id,admin:true,author,distribute,reviewOnly:!author,canReadRevision:true};
 }
 const admin=data.some((r:{papel:string})=>PROVA_REVIEW_ROLES.includes(r.papel));
 const author=admin||data.some((r:{papel:string})=>r.papel==="professor");
 const distribute=data.some((r:{papel:string})=>DISTRIBUTORS.includes(r.papel));
 // Pending revisions are never for secretaria/distribution; RLS narrows further
 // to direction, pedagogical authority, revision author and assigned teacher.
 const canReadRevision=data.some((r:{papel:string})=>["admin","admin_escola","diretor","staff_admin","admin_financeiro","professor"].includes(r.papel));
 return {ok:true as const,db,escolaId,userId:user.id,admin,author,distribute,reviewOnly:false,canReadRevision};
}
