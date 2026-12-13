import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import type { InstitutionalAuthority } from "./authority-contract";
/** Server-only rollout switch. SQL still checks actor, scope, current year and official preset. */
export function canUsePedagogicalCourseInstall(authority:InstitutionalAuthority|null){
  return process.env.KLASSE_INSTITUTIONAL_PORTAL==="true"&&
    process.env.NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE==="true"&&
    process.env.KLASSE_PEDAGOGICAL_COURSE_INSTALL_ENABLED==="true"&&
    authority?.membershipRole==="diretor_pedagogico"&&
    (["classes.read","classes.create","classes.edit","curriculum.read","curriculum.manage"] as const).every(cap=>authority.capabilities.includes(cap));
}

/** Distinct readiness contract: does not authorize publication or generic edits. */
export async function canUsePedagogicalCourseInstallScope(
  db:SupabaseClient<Database>,authority:InstitutionalAuthority|null,schoolId:string,
){
  if(!canUsePedagogicalCourseInstall(authority)||authority?.schoolId!==schoolId)return false;
  try{
    const {data,error}=await db.rpc("klasse_pedagogical_course_install_allowed_v1" as never,{p_school:schoolId} as never);
    return !error&&data===true;
  }catch{return false;}
}
