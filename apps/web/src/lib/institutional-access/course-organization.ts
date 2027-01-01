import {z} from "zod";
import type {NextResponse} from "next/server";
import type {supabaseServer} from "@/lib/supabaseServer";

type AuthClient=Awaited<ReturnType<typeof supabaseServer>>;
type RpcError={code?:string;message?:string};
type RpcClient={rpc:(name:string,args:Record<string,unknown>)=>Promise<{data:unknown;error:RpcError|null}>};
type CourseContext={db:RpcClient;client:AuthClient;courseAllowed:boolean};
type CourseRead={year:string|null;student:string|null;source:string|null;target:string|null};
type CourseWrite={year:string;student:string|null;source:string;target:string;revision:string;reason:string;confirm:boolean};
type Reply=(body:unknown,status?:number)=>NextResponse;
type Failure=(error:RpcError)=>NextResponse;
const uuid=z.string().uuid();

export function courseRoleAllowed(role:string){
 return ["diretor_pedagogico","diretor","admin","admin_escola","staff_admin","admin_financeiro"].includes(role);
}

// Reuse the canonical student/year/pole scope reader before either listing
// other courses or invoking the existing reviewed cross-course writer.
const courseSourceSchema=z.object({ok:z.literal(true),matricula_id:uuid,turma_atual_id:uuid,ano_letivo_id:uuid,ano_letivo:z.number().int()});
const coursePlanSchema=z.object({
 matricula_id:uuid,turma_origem_id:uuid,turma_destino_id:uuid,session_id:uuid,
 revision:z.string().regex(/^[a-f0-9]{32}$/),blockers:z.array(z.string()),
 equivalent_count:z.number().int().nonnegative(),history_only_count:z.number().int().nonnegative(),
 finance_count:z.number().int().nonnegative(),conclusions_count:z.number().int().nonnegative(),
 vagas_restantes:z.number().int().nonnegative(),mudanca_turno:z.boolean(),
 grades:z.array(z.object({discipline_name:z.string(),component:z.string(),disposition:z.string()})),
});
const courseMessages:Record<string,string>={
 ofertas_curriculares_incompletas:"As ofertas curriculares da origem ou do destino requerem verificação.",
 outros_vinculos_academicos:"Existem actividades, ofertas ou avaliações específicas que exigem conciliação.",
 processo_academico_em_curso:"Existe um processo académico activo. Conclua ou reveja-o antes de mudar o curso.",
 fecho_academico_em_curso:"O fecho académico está em processamento. Aguarde a conclusão.",
 processo_financeiro_em_curso:"Há uma pendência financeira ou pedido de pagamento em curso.",
 historico_financeiro_protegido:"Existem mensalidades com pagamentos, documentos ou outros registos protegidos. Reveja com o Financeiro antes de mudar o curso.",
 documento_academico_emitido:"Existe um documento académico válido que exige revisão antes da mudança de curso.",
 matriz_destino_nao_publicada:"A matriz da turma de destino não está publicada.",
 destino_sem_vagas:"A turma de destino não tem vagas.",
 historico_adicional_requer_revisao:"Existem outros registos académicos que exigem revisão.",
 pauta_oficial_ou_lote_existente:"Existe uma pauta oficial ou emissão em curso.",
 matriz_origem_nao_reconciliada:"O vínculo curricular de origem necessita de revisão.",
 notas_sem_vinculo_ou_sem_evidencia:"Não foi possível validar a origem das avaliações.",
 equivalencias_ambiguas:"Há avaliações sem correspondência inequívoca.",
 periodo_fechado_ou_invalido:"O prazo terminou. Solicite a reabertura à Direcção.",
};
async function courseSource(ctx:CourseContext,school:string,student:string|null,year:string|null,reply:Reply,failure:Failure){
 if(!ctx.courseAllowed)return {response:reply({ok:false,error:"Sem permissão para mudar o curso."},403)} as const;
 if(!student)return {response:reply({ok:false,error:"Aluno inválido."},400)} as const;
 const r=await ctx.db.rpc("klasse_class_organization_preview_v1",{p_school:school,p_year:year,p_student:student,p_source:null,p_target:null,p_kind:"individual"});
 if(r.error)return {response:failure(r.error)} as const;
 const source=courseSourceSchema.safeParse(r.data);
 if(!source.success||(year&&source.data.ano_letivo_id!==year))return {response:reply({ok:false,error:"A matrícula mudou. Actualize antes de continuar."},409)} as const;
 return {source:source.data} as const;
}
export async function courseRead(ctx:CourseContext,school:string,x:CourseRead,reply:Reply,failure:Failure){
 if(x.source!==null)return reply({ok:false,error:"Contexto inválido."},400);
 const checked=await courseSource(ctx,school,x.student,x.year,reply,failure);
 if("response" in checked)return checked.response;
 const source=checked.source;
 if(x.target){
  const r=await ctx.db.rpc("preview_course_transfer_v1",{p_escola_id:school,p_matricula_id:source.matricula_id,p_turma_destino_id:x.target});
  if(r.error)return failure(r.error);
  const plan=coursePlanSchema.safeParse(r.data);
  if(!plan.success||plan.data.matricula_id!==source.matricula_id||plan.data.turma_origem_id!==source.turma_atual_id||plan.data.turma_destino_id!==x.target||plan.data.session_id!==source.ano_letivo_id)
   return reply({ok:false,error:"A prévia já não corresponde à matrícula."},409);
  const p=plan.data;
  // Project only summary counts and academic labels. Never send the
  // reconciliation fingerprint input, financial records or raw academic rows.
  return reply({...source,target_turma_id:x.target,allow:p.blockers.length===0,revision:p.revision,
   blockers:p.blockers.map(code=>courseMessages[code]??"A alteração requer revisão."),
   avisos:["As notas equivalentes mantêm o valor. As restantes ficam no histórico; as mensalidades não serão duplicadas."],
   requer_confirmacao_historico:true,requer_conciliacao_academica:true,
   lotada:p.blockers.includes("destino_sem_vagas"),vagas_restantes:p.vagas_restantes,mudanca_turno:p.mudanca_turno,
   course_reconciliation:{revision:p.revision,session_id:p.session_id,equivalent_count:p.equivalent_count,history_only_count:p.history_only_count,finance_count:p.finance_count,conclusions_count:p.conclusions_count,grades:p.grades}});
 }
 // Session client only: turmas has restrictive allowed_turma and live-session
 // RLS, and the canonical source above has already checked allowed_aluno.
 const selection="id,nome,curso_id,classe_id,classe_num,turno,ano_letivo";
 const scope=()=>ctx.client.from("turmas").select(selection).eq("escola_id",school)
   .eq("session_id",source.ano_letivo_id).eq("ano_letivo_id",source.ano_letivo_id)
   .eq("status_validacao","ativo").eq("status_fecho","ABERTO");
 const origin=await scope().eq("id",source.turma_atual_id).maybeSingle();
 if(origin.error||!origin.data||!origin.data.curso_id||origin.data.classe_num==null)return reply({ok:false,error:"Não foi possível identificar o curso actual."},409);
 const list=await scope().eq("classe_num",origin.data.classe_num).neq("curso_id",origin.data.curso_id)
   .not("curso_id","is",null).not("classe_id","is",null).neq("id",source.turma_atual_id).order("nome").order("id").limit(201);
 if(list.error)return reply({ok:false,error:"Não foi possível consultar os cursos de destino."},503);
 if((list.data??[]).length>200)return reply({ok:false,error:"Há demasiadas turmas de destino."},409);
 const rows=[origin.data,...(list.data??[])];
 const courses=await ctx.client.from("cursos").select("id,nome").eq("escola_id",school).in("id",[...new Set(rows.map(t=>t.curso_id).filter((id):id is string=>Boolean(id)))]);
 if(courses.error)return reply({ok:false,error:"Não foi possível consultar os nomes dos cursos."},503);
 const names=new Map((courses.data??[]).map(c=>[c.id,c.nome]));
 return reply({...source,items:rows.map(t=>({...t,curso_nome:t.curso_id?names.get(t.curso_id)??null:null}))});
}
export async function courseApply(ctx:CourseContext,school:string,x:CourseWrite,reply:Reply,failure:Failure){
   if(!x.confirm)return reply({ok:false,error:"Confirme a preservação das notas e mensalidades."},409);
   const checked=await courseSource(ctx,school,x.student,x.year,reply,failure);
   if("response" in checked)return checked.response;
   const source=checked.source;
   if(source.turma_atual_id!==x.source||x.source===x.target)return reply({ok:false,error:"A matrícula mudou. Actualize a prévia."},409);
   const result=await ctx.db.rpc("reconcile_course_transfer_v1",{p_escola_id:school,p_matricula_id:source.matricula_id,p_turma_destino_id:x.target,p_revision:x.revision,p_motivo:x.reason});
   if(result.error)return failure(result.error);
   const body=z.object({ok:z.literal(true),matricula_id:uuid,turma_destino_id:uuid}).safeParse(result.data);
   if(!body.success||body.data.matricula_id!==source.matricula_id||body.data.turma_destino_id!==x.target)
    return reply({ok:false,error:"Resultado não confirmado. Actualize a matrícula antes de repetir."},502);
   return reply({ok:true,transferred:1,matricula_id:source.matricula_id,target_turma_id:x.target});
}
