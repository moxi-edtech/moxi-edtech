import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { InstitutionalAuthority } from "./authority-contract";

/** Purpose-bound preflight, not generic staff.manage or direct RH reads. */
export async function pedagogicalTeacherRegistrationPreflight(
  db: SupabaseClient, school: string, bi: string | null = null, disciplines: string[] = [],
): Promise<string> {
  if(process.env.KLASSE_INSTITUTIONAL_PORTAL !== "true") return "FORBIDDEN";
  const {data,error}=await db.rpc("klasse_pedagogical_teacher_registration_preflight_v1",{
    p_school:school,p_bi:bi,p_disciplines:disciplines,
  });
  if(error) return error.code==="42501" ? "FORBIDDEN" : "UNAVAILABLE";
  return ["OK","FORBIDDEN","BI_ALREADY_REGISTERED","INVALID_SKILLS","INVALID_BI"].includes(data as string) ? data as string : "UNAVAILABLE";
}

export async function canRegisterPedagogicalTeacher(db:SupabaseClient,authority:InstitutionalAuthority|null,school:string){
  if(authority?.membershipRole!=="diretor_pedagogico" || authority.schoolId!==school ||
    !authority.capabilities.includes("teachers.read") || !authority.capabilities.includes("teachers.assign"))return false;
  try{return await pedagogicalTeacherRegistrationPreflight(db,school)==="OK";}catch{return false;}
}
