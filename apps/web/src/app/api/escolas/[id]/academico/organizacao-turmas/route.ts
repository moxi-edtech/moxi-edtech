import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { correctionApply, correctionRead } from "@/lib/institutional-access/class-correction";
import { courseApply, courseRead, courseRoleAllowed } from "@/lib/institutional-access/course-organization";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const uuid=z.string().uuid();
const kind=z.enum(["individual","class","batch","course","correction"]);
const readSchema=z.object({year:uuid.nullable(),student:uuid.nullable(),source:uuid.nullable(),target:uuid.nullable(),kind});
const writeSchema=z.discriminatedUnion("action",[
 z.object({action:z.literal("transfer"),year:uuid,student:uuid.nullable(),source:uuid,target:uuid,kind,revision:z.string().regex(/^[a-f0-9]{32}$/),reason:z.string().trim().min(10).max(300),confirm:z.boolean()}),
 z.object({action:z.literal("archive"),source:uuid,reason:z.string().trim().min(10).max(300)}),
]);
type RpcError={code?:string;message?:string};
type AuthClient=Awaited<ReturnType<typeof supabaseServer>>;
type RpcClient={rpc:(name:string,args:Record<string,unknown>)=>Promise<{data:unknown;error:RpcError|null}>};
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
function failure(error:RpcError){
 const code=error.code??"UNAVAILABLE";
 if(code==="42501")return reply({ok:false,error:"Sem permissão para esta operação académica.",code},403);
 if(code==="PT409"||code==="40001"||code==="55P03")return reply({ok:false,error:"Os dados mudaram ou estão em processamento. Actualize a prévia e tente novamente.",code},409);
 if(code==="57014")return reply({ok:false,error:"A operação excedeu o tempo disponível. Actualize a lista e confirme o estado antes de repetir.",code},409);
 if(code==="P1050")return reply({ok:false,error:"Há histórico académico por conciliar. Nenhuma matrícula foi alterada.",code},409);
 if(code==="P1064")return reply({ok:false,error:"Há um pagamento em processamento. Aguarde a conciliação.",code},409);
 if(code==="23514"||code==="22023"||code==="P1052"||code==="P1051"||code==="P0001")return reply({ok:false,error:"A operação não pode ser concluída no estado actual. Reveja a turma, o ano, as vagas e o histórico.",code},409);
 return reply({ok:false,error:"Operação académica temporariamente indisponível.",code:"UNAVAILABLE"},503);
}
async function context(school:string):Promise<{response:NextResponse}|{db:RpcClient;client:AuthClient;ready:boolean;courseAllowed:boolean}>{
 const supabase=await supabaseServer();
 const {data:{user},error}=await supabase.auth.getUser();
 if(error||!user)return {response:reply({ok:false,error:"Sessão expirada."},401)} as const;
 const resolved=await resolveEscolaIdForUser(supabase,user.id,school);
 if(resolved!==school)return {response:reply({ok:false,error:"Escola não autorizada."},403)} as const;
 const authority=await readInstitutionalAuthority(supabase,school,user.id);
 if(!authority)return {response:reply({ok:false,error:"Acesso não autorizado."},403)} as const;
 const role=authority.membershipRole;
 const allowed=role==="diretor_pedagogico"
   ? process.env.KLASSE_INSTITUTIONAL_PORTAL==="true"&&authority.capabilities.includes("classes.edit")&&authority.capabilities.includes("students.read")
   : role==="diretor" ? authority.capabilities.includes("classes.edit")
   : role==="admin_financeiro" ? authority.portal==="operacoes"
   : role==="admin"||role==="admin_escola"||role==="staff_admin" ? authority.portal==="admin"
   : role==="secretaria"||role==="admin_secretaria"||role==="admin_secretario"||role==="secretaria_financeiro" ? authority.portal==="secretaria"
   : false;
 if(!allowed) return {response:reply({ok:false,error:"Acesso não autorizado."},403)} as const;
 const db=supabase as unknown as RpcClient;
 const ready=await db.rpc("klasse_class_organization_ready_v1",{p_school:school});
 if(ready.error&&ready.error.code!=="PGRST202")return {response:reply({ok:false,error:"Não foi possível verificar a organização de turmas."},503)} as const;
 // Course reconciliation is deliberately narrower than class organization:
 // no finance-only or secretary role is silently granted the #946 writer.
 const courseAllowed=courseRoleAllowed(role);
 return {db,client:supabase,courseAllowed,ready:!ready.error&&ready.data===true} as const;
}
type Params={params:Promise<{id:string}>};
export async function GET(request:Request,{params}:Params){
 const {id:school}=await params;
 if(!uuid.safeParse(school).success)return reply({ok:false,error:"Escola inválida."},400);
 try{
  const ctx=await context(school);if("response" in ctx)return ctx.response;
  const q=new URL(request.url).searchParams;
  if(q.get("ready")==="1")return reply({ok:true,ready:ctx.ready,course_ready:ctx.ready&&ctx.courseAllowed});
  if(!ctx.ready)return reply({ok:false,error:"A organização de turmas ainda não está disponível nesta escola."},503);
  if(q.get("history")==="1"){
   const selection=z.object({student:uuid,year:uuid.nullable()}).safeParse({student:q.get("student"),year:q.get("year")});
   if(!selection.success)return reply({ok:false,error:"Selecção inválida."},400);
   const h=await ctx.db.rpc("klasse_class_organization_history_v1",{p_school:school,p_student:selection.data.student,p_year:selection.data.year});
   if(h.error)return failure(h.error);
   const projection=z.object({ok:z.literal(true),has_more:z.boolean(),items:z.array(z.object({id:uuid,created_at:z.string(),source_name:z.string(),target_name:z.string(),note_count:z.number().int().nonnegative(),notes:z.array(z.object({discipline:z.string().nullable(),component:z.string().nullable(),term:z.number().int().nullable(),value:z.number().nullable(),exempt:z.boolean()}))})).max(50)}).safeParse(h.data);
   if(!projection.success)return reply({ok:false,error:"Histórico indisponível."},503);
   return reply(projection.data);
  }
  const parsed=readSchema.safeParse({year:q.get("year"),student:q.get("student"),source:q.get("source"),target:q.get("target"),kind:q.get("kind")});
  if(!parsed.success)return reply({ok:false,error:"Selecção inválida."},400);
  const x=parsed.data;
  if(x.kind==="course")return await courseRead(ctx,school,x,reply,failure);
  if(x.kind==="correction")return await correctionRead(ctx.db,school,x,reply,failure);
  const result=await ctx.db.rpc("klasse_class_organization_preview_v1",{p_school:school,p_year:x.year,p_student:x.student,p_source:x.source,p_target:x.target,p_kind:x.kind});
  if(result.error)return failure(result.error);
  if(!result.data||typeof result.data!=="object"||(result.data as {ok?:boolean}).ok!==true)return reply({ok:false,error:"Prévia indisponível."},503);
  return reply(result.data);
 }catch{return reply({ok:false,error:"Consulta temporariamente indisponível."},503);}
}
export async function POST(request:Request,{params}:Params){
 const {id:school}=await params;
 if(!uuid.safeParse(school).success)return reply({ok:false,error:"Escola inválida."},400);
 try{
  const ctx=await context(school);if("response" in ctx)return ctx.response;
  if(!ctx.ready)return reply({ok:false,error:"A organização de turmas ainda não está disponível nesta escola."},503);
  const parsed=writeSchema.safeParse(await request.json().catch(()=>null));
  if(!parsed.success)return reply({ok:false,error:"Reveja a confirmação e informe o motivo."},400);
  const x=parsed.data;
  if(x.action==="transfer"&&x.kind==="course")return await courseApply(ctx,school,x,reply,failure);
  if(x.action==="transfer"&&x.kind==="correction")return await correctionApply(ctx.db,school,x,reply,failure);
  const result=x.action==="archive"?await ctx.db.rpc("klasse_archive_class_v1",{p_school:school,p_turma:x.source,p_reason:x.reason}):
    await ctx.db.rpc("klasse_class_organization_apply_v1",{p_school:school,p_year:x.year,p_student:x.student,p_source:x.source,p_target:x.target,p_kind:x.kind,p_revision:x.revision,p_reason:x.reason,p_confirm:x.confirm});
  if(result.error)return failure(result.error);
  const body=z.object({archived:z.literal(true),already_archived:z.boolean().optional()}).safeParse(result.data);
  if(x.action==="archive"&&body.success)return reply({ok:true,...body.data});
  const transfer=z.object({transferred:z.number().int().positive(),target_turma_id:uuid,matricula_id:uuid.optional()}).safeParse(result.data);
  if(x.action==="transfer"&&transfer.success&&transfer.data.target_turma_id===x.target)return reply({ok:true,...transfer.data});
  return reply({ok:false,error:"Não foi possível confirmar o resultado. Actualize os dados antes de repetir."},502);
 }catch{return reply({ok:false,error:"Operação temporariamente indisponível. Actualize os dados antes de repetir."},503);}
}
