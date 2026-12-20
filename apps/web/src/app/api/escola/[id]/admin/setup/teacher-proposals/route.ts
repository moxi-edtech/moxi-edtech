import { hasPedagogicalCapability } from "@/lib/institutional-access/authority.server";
import {NextResponse} from "next/server";
import {z} from "zod";
import {createRouteClient} from "@/lib/supabase/route-client";
import {authenticateSetupRequest} from "@/lib/api/setupAccess";
import {resolveEscolaIdForUser} from "@/lib/tenant/resolveEscolaIdForUser";
import {authorizeTeacherManage} from "@/lib/escola/disciplinas";
const query=z.object({year:z.string().uuid(),turma:z.string().uuid(),matrix:z.string().uuid().optional()});
export const dynamic="force-dynamic";
export async function GET(req:Request,{params}:{params:Promise<{id:string}>}){
 const url=new URL(req.url);
 const parsed=query.safeParse({year:url.searchParams.get("year"),turma:url.searchParams.get("turma"),matrix:url.searchParams.get("matrix")??undefined});
 if(!parsed.success)return NextResponse.json({ok:false,error:"Seleccione a turma e o ano lectivo."},{status:400});
 const supabase=await createRouteClient();
 const auth=await authenticateSetupRequest(supabase);if(!auth.ok)return auth.response;
 const {id}=await params;
 // Resolve the actual tenant before checking this teacher operation.
 const escolaId=await resolveEscolaIdForUser(supabase as any,auth.user.id,id,id);
 if(!escolaId)return NextResponse.json({ok:false,error:"Sem acesso à escola."},{status:403});
 if(!(await authorizeTeacherManage(supabase as any,escolaId,auth.user.id)).allowed
   &&!(await hasPedagogicalCapability(supabase as any,escolaId,"teachers.assign",auth.user.id)))
   return NextResponse.json({ok:false,error:"Sem permissão."},{status:403});
 const {data,error}=await (supabase as any).rpc("school_teacher_proposals_v1",{p_escola_id:escolaId,p_year:parsed.data.year,p_turma:parsed.data.turma});
 if(error||!data?.ok||data.turmaId!==parsed.data.turma||data.yearId!==parsed.data.year||!Array.isArray(data.items))
 return NextResponse.json({ok:false,error:"Não foi possível confirmar as propostas. Actualize a turma."},{status:error?.code==="42501"?403:(error?.code==="40001"||error?.code==="PT409")?409:503});
 // Single-subject callers (timetable quick picker) ask for one matrix row;
 // filter here so the response carries only that subject instead of every
 // proposal of the turma. The RPC itself is unchanged.
 if(parsed.data.matrix){
  const only=(rows:unknown)=>Array.isArray(rows)?rows.filter((row:any)=>row?.matrixId===parsed.data.matrix):rows;
  return NextResponse.json({...data,items:only(data.items),assignedItems:only(data.assignedItems)},{headers:{"Cache-Control":"private, no-store"}});
 }
 return NextResponse.json(data,{headers:{"Cache-Control":"private, no-store"}});
}
