import {NextResponse} from "next/server";
import {z} from "zod";
import {createRouteClient} from "@/lib/supabase/route-client";
import {authenticateSetupRequest,resolveSetupAccess} from "@/lib/api/setupAccess";
const uuid=z.string().uuid();
const schema=z.discriminatedUnion("action",[
 z.object({action:z.literal("list"),year:uuid}).strict(),
 z.object({action:z.literal("repair"),year:uuid,kind:z.enum(["academic_mirror","assignment","skill","conflict"]),target:uuid,owner:uuid,expected:z.object({direct:uuid,mirror:uuid,mirror_id:uuid,titular:uuid.nullable(),regime:z.enum(["monodocencia","misto","pluridocencia"]),matrix:uuid}).strict().nullable().optional()}).strict(),
]);
export const dynamic="force-dynamic";
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
 const parsed=schema.safeParse(await req.json().catch(()=>null));
 if(!parsed.success)return NextResponse.json({ok:false,error:"Dados inválidos."},{status:400});
 const supabase=await createRouteClient();
 const auth=await authenticateSetupRequest(supabase);if(!auth.ok)return auth.response;
 const {id}=await params;
 const access=await resolveSetupAccess({supabase,user:auth.user,requestedEscolaId:id,route:"setup/teacher-repair"});if(!access.ok)return access.response;
 const input=parsed.data;
 const {data,error}=await (supabase as any).rpc("school_teacher_repair_v1",{p_escola_id:access.escolaId,p_year:input.year,p_action:input.action,
 p_kind:input.action==="repair"?input.kind:null,p_target:input.action==="repair"?input.target:null,p_owner:input.action==="repair"?input.owner:null,p_expected:input.action==="repair"?input.expected??null:null});
 if(error||!data?.ok)return NextResponse.json({ok:false,error:error?.code==="42501"?"Sem permissão.":["40001","PT409"].includes(error?.code??"")?"O vínculo mudou. Actualize as pendências.":"Não foi possível confirmar o vínculo com segurança."},{status:error?.code==="42501"?403:["40001","PT409"].includes(error?.code??"")?409:503});
 return NextResponse.json(data,{headers:{"Cache-Control":"no-store"}});
}
