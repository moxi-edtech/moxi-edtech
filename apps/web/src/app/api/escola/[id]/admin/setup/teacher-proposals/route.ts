import { hasPedagogicalCapability } from "@/lib/institutional-access/authority.server";
import {NextResponse} from "next/server";
import {z} from "zod";
import {createRouteClient} from "@/lib/supabase/route-client";
import {authenticateSetupRequest,resolveSetupAccess} from "@/lib/api/setupAccess";
import {authorizeTeacherManage} from "@/lib/escola/disciplinas";
const query=z.object({year:z.string().uuid(),turma:z.string().uuid()});
export const dynamic="force-dynamic";
export async function GET(req:Request,{params}:{params:Promise<{id:string}>}){
 const url=new URL(req.url);
 const parsed=query.safeParse({year:url.searchParams.get("year"),turma:url.searchParams.get("turma")});
 if(!parsed.success)return NextResponse.json({ok:false,error:"Seleccione a turma e o ano lectivo."},{status:400});
 const supabase=await createRouteClient();
 const auth=await authenticateSetupRequest(supabase);if(!auth.ok)return auth.response;
 const {id}=await params;
 // DP exception applies ONLY to this proposal reader; never to setupAccess.
 const pedagogical=z.string().uuid().safeParse(id).success && await hasPedagogicalCapability(supabase as any,id,"teachers.assign");
 let escolaId=id;
 if(!pedagogical){
   const access=await resolveSetupAccess({supabase,user:auth.user,requestedEscolaId:id,route:"setup/teacher-proposals"});if(!access.ok)return access.response;
   escolaId=access.escolaId;
   const permission=await authorizeTeacherManage(supabase as any,escolaId,auth.user.id);
   if(!permission.allowed)return NextResponse.json({ok:false,error:"Sem permissão."},{status:403});
 }
 const {data,error}=await (supabase as any).rpc("school_teacher_proposals_v1",{p_escola_id:escolaId,p_year:parsed.data.year,p_turma:parsed.data.turma});
 if(error||!data?.ok||data.turmaId!==parsed.data.turma||data.yearId!==parsed.data.year||!Array.isArray(data.items))
 return NextResponse.json({ok:false,error:"Não foi possível confirmar as propostas. Actualize a turma."},{status:error?.code==="42501"?403:(error?.code==="40001"||error?.code==="PT409")?409:503});
 return NextResponse.json(data,{headers:{"Cache-Control":"private, no-store"}});
}
