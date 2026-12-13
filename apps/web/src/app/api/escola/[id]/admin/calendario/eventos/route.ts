import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { canUsePedagogicalCalendarSettings } from "@/lib/institutional-access/calendar-settings-release.server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const bodySchema = z.object({
 ano_letivo_id:z.string().uuid(), action:z.enum(["create","delete"]),
 event:z.object({ id:z.string().uuid(), nome:z.string().trim().min(1).max(200),
  tipo:z.enum(["FERIADO","EVENTO_ESCOLA"]), data_inicio:date, data_fim:date }).strict(),
 motivo:z.string().trim().min(5).max(1000),
}).strict();
function reply(body:Record<string,unknown>,status=200) {
 return NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
}
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}) {
 try {
  const db=await supabaseServerTyped<any>();
  const {data:auth,error:authError}=await db.auth.getUser();
  if(authError||!auth.user)return reply({ok:false,error:"Não autenticado."},401);
  const {id}=await params;
  const school=await resolveEscolaIdForUser(db,auth.user.id,id);
  if(!school)return reply({ok:false,error:"Sem acesso a esta escola."},403);
  const authority=await readInstitutionalAuthority(db,school,auth.user.id);
  if(authority?.membershipRole==="diretor_pedagogico") {
   if(!await canUsePedagogicalCalendarSettings(db,authority,school))
    return reply({ok:false,error:"A configuração do calendário ainda não está disponível para este âmbito."},403);
  } else {
   const access=await requireRoleInSchool({supabase:db,escolaId:school,roles:["admin","admin_escola","diretor"]});
   if(access.error)return access.error;
  }
  const parsed=bodySchema.safeParse(await req.json().catch(()=>null));
  if(!parsed.success)return reply({ok:false,error:"Reveja o evento, as datas e o motivo."},400);
  const body=parsed.data;
  const {data,error}=await db.rpc("klasse_save_school_calendar_event_v1",{
   p_school:school,p_year:body.ano_letivo_id,p_action:body.action,p_event:body.event,p_motivo:body.motivo,
  });
  if(error) {
   if(error.code==="42501")return reply({ok:false,error:"Sem permissão para alterar este calendário."},403);
   if(error.code==="40001")return reply({ok:false,code:"ACADEMIC_CALENDAR_CONFLICT",error:"O evento mudou. Actualize o calendário antes de tentar novamente."},409);
   if(["22023","22007","22008","22P02","23514"].includes(error.code))return reply({ok:false,error:"O evento não pode alterar o calendário oficial e deve pertencer ao ano activo."},400);
   return reply({ok:false,error:"Não foi possível guardar o evento. Actualize o calendário para verificar o resultado."},503);
  }
  return reply({ok:true,event:data});
 } catch {return reply({ok:false,error:"Não foi possível guardar o evento."},503);}
}
