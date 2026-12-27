import "server-only";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
export function academicWhatsappInstalled(env:Record<string,string|undefined>=process.env){
  return /^[0-9a-f-]{36}$/i.test(env.WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID??"");
}
export async function revokeAcademicWhatsappPhone(phone:string){
  const r=await (supabaseServerRole() as any).rpc("academic_whatsapp_revoke_phone_v1",{p_phone:phone});
  if(r.error)throw new Error("ACADEMIC_WHATSAPP_REVOKE_UNAVAILABLE");
}
export async function updateAcademicWhatsappStatus(id:string,status:string){
  if(!id||id.length>512||!["delivered","read","failed"].includes(status))return;
  const r=await (supabaseServerRole() as any).rpc("academic_whatsapp_status_v1",{p_provider_id:id,p_status:status});
  if(r.error)throw new Error("ACADEMIC_WHATSAPP_STATUS_UNAVAILABLE");
}
