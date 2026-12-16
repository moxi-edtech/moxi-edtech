import { academicFinanceReleaseReady, academicFinanceReleaseUnavailable } from "@/lib/server/academic-finance-release";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { afterCurriculumPublication } from "@/lib/curriculo/afterPublication";

export const dynamic = "force-dynamic";
const uuid=z.string().uuid();
const scope=z.object({cursoId:uuid,classeId:uuid,anoLetivoId:uuid,curriculumId:uuid});
const fields=z.object({carga:z.number().int().min(1).max(40),periodos:z.array(z.number().int().min(1).max(3)).min(1).max(3).refine(v=>new Set(v).size===v.length),
 horario:z.boolean(),media:z.boolean(),classificacao:z.enum(["core","complementar","optativa"])});
const evaluation=z.object({mode:z.enum(["inherit_school","custom","inherit_disciplina"]),modelId:uuid.nullable(),baseId:uuid.nullable()}).strict();
const schema=z.discriminatedUnion("action",[
 scope.extend({action:z.literal("load"),matrixId:uuid,carga:z.number().int().min(1).max(40),actorId:uuid}).strict(),
 scope.merge(fields).extend({action:z.literal("edit"),matrixId:uuid,evaluation:evaluation.optional()}).strict(),
 scope.merge(fields).extend({action:z.literal("create"),nome:z.string().trim().min(3).max(180),sigla:z.string().regex(/^[A-Z0-9_-]{2,12}$/),area:z.string().max(180).nullable(),isAvaliavel:z.boolean(),evaluation}).strict(),
 scope.extend({action:z.literal("remove"),matrixId:uuid}).strict(),
 scope.extend({action:z.literal("group"),group:z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),disciplineIds:z.array(uuid).max(64).refine(v=>v.length!==1&&new Set(v).size===v.length),exits:z.record(uuid,z.enum(["core","complementar","optativa","remove"])).refine(v=>Object.keys(v).length<=64).optional()}).strict()
]);
const reply=(error:string,status:number)=>NextResponse.json({ok:false,error},{status,headers:{"Cache-Control":"no-store"}});
const messages:Record<string,string>={
 CURRICULO_DRAFT_PENDING:"Existem rascunhos concorrentes nesta classe. Actualize o currículo.",
 CURRICULUM_DRAFT_REBASE_FORBIDDEN:"O rascunho não pôde ser preservado. Nenhuma alteração foi aplicada.",
 HORARIO_DOCENTE_IDENTIDADE:"A carga afecta vínculos docentes existentes. Nenhuma alteração foi aplicada.",
 RAA_OFFERING_MODEL_IMMUTABLE:"A disciplina tem evidência académica protegida. Nenhuma alteração foi aplicada.",
 CURRICULO_SOURCE_REVIEW_REQUIRED:"A disciplina mudou ou tem uma configuração especial. Actualize o currículo antes de continuar.",
 CURRICULUM_OFFERING_REVIEW_REQUIRED:"A alteração é incompatível com uma disciplina já vinculada às turmas. Nenhuma alteração foi aplicada.",
 CURRICULUM_IMPACT_CONFIRM_REQUIRED:"Há avaliações por criar. Reveja e publique o currículo da classe antes de alterar a carga.",
 CURRICULO_PUBLICATION_REJECTED:"A alteração não cumpre as regras do currículo. Nenhuma alteração foi aplicada.",
 CURRICULO_CHANGED:"O currículo mudou. Actualize antes de repetir.",
 ACADEMIC_CONTEXT_RETRY:"Outra operação académica está em curso. Actualize e tente novamente.",
 CURRICULO_SCOPE_INVALID:"A classe ou o ano lectivo já não está disponível.",
 CURRICULO_REMOVAL_REVIEW_REQUIRED:"A disciplina tem vínculos activos, é utilizada por outra disciplina ou é a última da classe. Nenhuma alteração foi aplicada.",
 CURRICULO_EVALUATION_REVIEW_REQUIRED:"Confirme o modelo de avaliação ou a disciplina de referência.",
 CURRICULAR_CHOICE_INVALID:"Uma escolha precisa de duas alternativas ou deve ser dissolvida.",
 CURRICULAR_LANGUAGE_COMPONENTS_DISTINCT:"Língua Estrangeira e Língua Estrangeira II são componentes curriculares distintos. Configure as alternativas de cada componente separadamente.",
 CURRICULAR_GROUP_EXIT_REQUIRED:"Indique o destino de cada disciplina retirada da escolha.",
 CURRICULAR_GROUP_LIVE_REVIEW_REQUIRED:"Há turmas activas afectadas por esta mudança. Nenhuma alteração foi aplicada. Reveja os vínculos antes de continuar ou prepare o currículo do próximo ano lectivo.",
 CURRICULAR_CHOICE_SUBJECT_INVALID:"Uma das disciplinas já pertence a outra escolha.",
 CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID:"As turmas existentes precisam de escolhas compatíveis antes de aplicar.",
 CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED:"As escolhas entram em conflito com disciplinas já atribuídas às turmas.",
 CURRICULO_CATALOGUE_REVIEW_REQUIRED:"Já existe uma disciplina com estes dados de identificação diferentes.",
 CURRICULO_SUBJECT_ALREADY_PRESENT:"Esta disciplina já pertence à classe.",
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
  const requested=(await params).id;
  const school=await resolveEscolaIdForUser(db as any,data.user.id,requested);
  if(!school||(p.action==="load"&&(school!==requested||data.user.id!==p.actorId)))return reply("Sem permissão ou sessão alterada.",403);
  if (!await academicFinanceReleaseReady(db)) return academicFinanceReleaseUnavailable();
  const {data:result,error}=await (db as any).rpc("curriculo_atomic_edit_v1",{
   p_escola_id:school,p_ano_letivo_id:p.anoLetivoId,p_curso_id:p.cursoId,p_classe_id:p.classeId,
   p_matrix_id:"matrixId" in p?p.matrixId:null,p_expected_curriculo_id:p.curriculumId,
   p_carga:"carga" in p?p.carga:null,p_periodos:"periodos" in p?p.periodos:null,
   p_horario:"horario" in p?p.horario:null,p_media:"media" in p?p.media:null,p_classificacao:"classificacao" in p?p.classificacao:null,
   p_action:p.action,p_options:p.action==="create"?{nome:p.nome,sigla:p.sigla,area:p.area,isAvaliavel:p.isAvaliavel,...p.evaluation}:
     p.action==="load"?{actorId:p.actorId}:p.action==="edit"?p.evaluation??{}:p.action==="group"?{group:p.group,disciplineIds:p.disciplineIds,...(p.exits===undefined?{}:{exits:p.exits})}:{}
  });
  if(error){
   if(error.code==="42501")return reply("Sem permissão para personalizar o currículo.",403);
   const known=messages[error.message];
   return reply(known??"Não foi possível confirmar a operação. Actualize o currículo antes de repetir.",known||["PT409","40001","23514"].includes(error.code)?409:503);
  }
  if(result?.ok!==true)return reply("Não foi possível confirmar a operação. Actualize o currículo.",503);
  if(result.unchanged===true)return NextResponse.json({ok:true,data:{unchanged:true}},{headers:{"Cache-Control":"no-store"}});
  if(result.reviewRequired===true){
   const prepared=z.object({reviewRequired:z.literal(true),draftId:uuid,version:z.number().int().positive(),assessments:z.number().int().positive(),unchanged:z.literal(false)}).safeParse(result);
   if(!prepared.success)return reply("Não foi possível confirmar o rascunho. Actualize o currículo.",503);
   return NextResponse.json({ok:true,data:prepared.data},{headers:{"Cache-Control":"no-store"}});
  }
  const committed=z.object({publishedId:uuid,version:z.number().int().positive(),unchanged:z.literal(false),pendingPreserved:z.boolean().optional()}).safeParse(result);
  if(!committed.success)return reply("Não foi possível confirmar a versão aplicada. Actualize o currículo.",503);
  let followUp={eventsPending:true,notificationPending:true,scheduleReviewPending:true,scheduleReview:[] as {id:string;nome:string}[]};
  try{followUp=await afterCurriculumPublication({supabase:db,escolaId:school,anoLetivoId:p.anoLetivoId,actorId:data.user.id,
   scopes:[{cursoId:p.cursoId,classeId:p.classeId,version:committed.data.version,publishedId:committed.data.publishedId}]});}catch{/* committed: follow-up failures never undo publication */}
  return NextResponse.json({ok:true,data:{...committed.data,followUp}},{headers:{"Cache-Control":"no-store"}});
 }catch{return reply("Não foi possível confirmar a operação. Actualize o currículo antes de repetir.",503);}
}
