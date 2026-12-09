import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { afterCurriculumPublication } from "@/lib/curriculo/afterPublication";

export const dynamic = "force-dynamic";
const uuid=z.string().uuid();
const schema=z.object({cursoId:uuid,classeId:uuid,anoLetivoId:uuid,matrixId:uuid,curriculumId:uuid,
 carga:z.number().int().min(1).max(40),periodos:z.array(z.number().int().min(1).max(3)).min(1).max(3).refine(v=>new Set(v).size===v.length),
 horario:z.boolean(),media:z.boolean(),classificacao:z.enum(["core","complementar","optativa"])}).strict();
const reply=(error:string,status:number)=>NextResponse.json({ok:false,error},{status,headers:{"Cache-Control":"no-store"}});
const messages:Record<string,string>={
 CURRICULO_DRAFT_PENDING:"Existem alterações por aplicar nesta classe. Conclua-as primeiro.",
 CURRICULO_SOURCE_REVIEW_REQUIRED:"A disciplina mudou ou tem uma configuração especial. Actualize o currículo antes de continuar.",
 CURRICULUM_OFFERING_REVIEW_REQUIRED:"A alteração é incompatível com uma disciplina já vinculada às turmas. Nenhuma alteração foi aplicada.",
 CURRICULO_PUBLICATION_REJECTED:"A alteração não cumpre as regras do currículo. Nenhuma alteração foi aplicada.",
 CURRICULO_CHANGED:"O currículo mudou. Actualize antes de repetir.",
 ACADEMIC_CONTEXT_RETRY:"Outra operação académica está em curso. Actualize e tente novamente.",
 CURRICULO_SCOPE_INVALID:"A classe ou o ano lectivo já não está disponível.",
};
export async function POST(req:NextRequest,{params}:{params:Promise<{id:string}>}){
 if(process.env.NEXT_PUBLIC_KLASSE_CURRICULUM_ATOMIC_EDIT!=="true")return reply("A aplicação directa ainda não está disponível.",503);
 const input=schema.safeParse(await req.json().catch(()=>null));
 if(!input.success)return reply("Confirme os dados da disciplina.",400);
 const p=input.data;
 try{
  const db=await createRouteClient();
  const {data}=await db.auth.getUser();
  if(!data.user)return reply("Sessão expirada.",401);
  const school=await resolveEscolaIdForUser(db as any,data.user.id,(await params).id);
  if(!school)return reply("Sem permissão.",403);
  const {data:result,error}=await (db as any).rpc("curriculo_atomic_edit_v1",{
   p_escola_id:school,p_ano_letivo_id:p.anoLetivoId,p_curso_id:p.cursoId,p_classe_id:p.classeId,
   p_matrix_id:p.matrixId,p_expected_curriculo_id:p.curriculumId,p_carga:p.carga,p_periodos:p.periodos,
   p_horario:p.horario,p_media:p.media,p_classificacao:p.classificacao
  });
  if(error){
   if(error.code==="42501")return reply("Sem permissão para personalizar o currículo.",403);
   const known=messages[error.message];
   return reply(known??"Não foi possível confirmar a operação. Actualize o currículo antes de repetir.",known||["PT409","40001","23514"].includes(error.code)?409:503);
  }
  if(result?.ok!==true)return reply("Não foi possível confirmar a operação. Actualize o currículo.",503);
  if(result.unchanged===true)return NextResponse.json({ok:true,data:{unchanged:true}},{headers:{"Cache-Control":"no-store"}});
  const committed=z.object({publishedId:uuid,version:z.number().int().positive(),unchanged:z.literal(false)}).safeParse(result);
  if(!committed.success)return reply("Não foi possível confirmar a versão aplicada. Actualize o currículo.",503);
  let followUp={eventsPending:true,notificationPending:true,scheduleReviewPending:true,scheduleReview:[] as {id:string;nome:string}[]};
  try{followUp=await afterCurriculumPublication({supabase:db,escolaId:school,anoLetivoId:p.anoLetivoId,actorId:data.user.id,
   scopes:[{cursoId:p.cursoId,classeId:p.classeId,version:committed.data.version,publishedId:committed.data.publishedId}]});}catch{/* committed: follow-up failures never undo publication */}
  return NextResponse.json({ok:true,data:{...committed.data,followUp}},{headers:{"Cache-Control":"no-store"}});
 }catch{return reply("Não foi possível confirmar a operação. Actualize o currículo antes de repetir.",503);}
}
