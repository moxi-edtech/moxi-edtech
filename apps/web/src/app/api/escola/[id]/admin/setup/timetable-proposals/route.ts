import {NextResponse} from "next/server";
import {z} from "zod";
import {createRouteClient} from "@/lib/supabase/route-client";
import {authenticateSetupRequest,resolveSetupAccess} from "@/lib/api/setupAccess";
import {authorizePedagogicalManage} from "@/lib/escola/disciplinas";
import {planSchool,type PlanningSnapshot} from "@/lib/horarios/school-planning";
export const dynamic="force-dynamic";
export async function GET(req:Request,{params}:{params:Promise<{id:string}>}){
 const year=z.string().uuid().safeParse(new URL(req.url).searchParams.get("year"));
 if(!year.success)return NextResponse.json({ok:false,error:"Ano lectivo inválido."},{status:400});
 const supabase=await createRouteClient();
 const auth=await authenticateSetupRequest(supabase);if(!auth.ok)return auth.response;
 const {id}=await params;
 const access=await resolveSetupAccess({supabase,user:auth.user,requestedEscolaId:id,route:"setup/timetable-proposals"});if(!access.ok)return access.response;
 const permission=await authorizePedagogicalManage(supabase as any,access.escolaId,auth.user.id);
 if(!permission.allowed)return NextResponse.json({ok:false,error:"Sem permissão."},{status:403});
 const {data,error}=await (supabase as any).rpc("school_timetable_planning_snapshot_v1",{p_escola_id:access.escolaId,p_year:year.data});
 if(error||!data?.ok||data.yearId!==year.data)return NextResponse.json({ok:false,error:"Não foi possível confirmar todos os dados do planeamento."},{status:error?.code==="42501"?403:(error?.code==="40001"||error?.code==="PT409")?409:error?.code==="54000"?422:503});
 try{return NextResponse.json(planSchool(data as PlanningSnapshot),{headers:{"Cache-Control":"private, no-store"}});}
 catch{return NextResponse.json({ok:false,error:"Existem dados de tempos, salas ou disponibilidade por reconciliar, ou o limite do planeamento foi atingido."},{status:409});}
}
