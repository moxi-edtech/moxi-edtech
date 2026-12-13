import {NextResponse} from "next/server";
import {z} from "zod";
import {createRouteClient} from "@/lib/supabase/route-client";
import {resolveEscolaIdForUser} from "@/lib/tenant/resolveEscolaIdForUser";
import {authorizeTeacherManage} from "@/lib/escola/disciplinas";
const uuid=z.string().uuid();
const scope=z.object({turma_id:uuid,year_id:uuid,matrix_id:uuid,actor_id:uuid});
const write=scope.extend({profile_id:uuid}).strict();
const reply=(data:Record<string,unknown>,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
async function access(id:string,context:z.infer<typeof scope>){
 const s=await createRouteClient();
 const {data:{user}}=await s.auth.getUser();
 if(!user||user.id!==context.actor_id)return null;
 const school=await resolveEscolaIdForUser(s as any,user.id,id);
 if(school!==id||!(await authorizeTeacherManage(s as any,id,user.id)).allowed)return null;
 const {data,error}=await (s as any).rpc("pedagogical_timetable_editor_v1",{p_escola_id:id,p_turma_id:context.turma_id,p_ano_letivo_id:context.year_id});
 if(error||!Array.isArray(data?.subjects)||!data.subjects.some((row:{curso_matriz_id?:string})=>row.curso_matriz_id===context.matrix_id))return null;
 return s;
}
export async function GET(req:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;const p=new URL(req.url).searchParams;
 const parsed=scope.safeParse(Object.fromEntries(["turma_id","year_id","matrix_id","actor_id"].map(k=>[k,p.get(k)])));
 if(!uuid.safeParse(id).success||!parsed.success)return reply({ok:false,error:"Contexto inválido."},400);
 const s=await access(id,parsed.data);if(!s)return reply({ok:false,error:"Sem permissão ou contexto desactualizado."},403);
 const page=z.coerce.number().int().min(0).max(1000).safeParse(p.get("page")??0);
 if(!page.success)return reply({ok:false,error:"Página inválida."},400);
 const {data,error}=await s.from("teachers").select("profile_id,nome_completo,turnos_disponiveis").eq("escola_id",id).order("nome_completo").order("profile_id").range(page.data*50,page.data*50+50);
 if(error)return reply({ok:false,error:"Não foi possível consultar os docentes."},503);
 return reply({ok:true,items:(data??[]).slice(0,50),hasMore:(data??[]).length>50});
}
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;const parsed=write.safeParse(await req.json().catch(()=>null));
 if(!uuid.safeParse(id).success||!parsed.success)return reply({ok:false,error:"Contexto inválido."},400);
 const s=await access(id,parsed.data);if(!s)return reply({ok:false,error:"Sem permissão ou contexto desactualizado."},403);
 const {turma_id,year_id,matrix_id,profile_id}=parsed.data;
 const {error}=await (s as any).rpc("update_teacher_details_atomic",{p_escola_id:id,p_profile_id:profile_id,p_details:{eligibility_add:true,turma_id,year_id,matrix_id},p_skill_ids:[]});
 if(error)return reply({ok:false,error:"Não foi possível confirmar a competência e o turno. Actualize os docentes."},409);
 return reply({ok:true});
}
