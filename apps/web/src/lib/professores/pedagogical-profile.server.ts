import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

type ProfileResult = {status:string;teacher?:{user_id:string;email:string;nome:string;profile_revision?:string};credentials_allowed?:boolean};

/** Live, purpose-bound DB contract; no legacy role alias or raw identity RLS. */
export async function readPedagogicalTeacherProfile(db: SupabaseClient, school: string, profile: string | null = null, bi: string | null = null, disciplines: string[] | null = null): Promise<ProfileResult> {
  if (process.env.KLASSE_INSTITUTIONAL_PORTAL !== "true") return {status:"FORBIDDEN"} as const;
  const {data,error} = await db.rpc("klasse_pedagogical_teacher_profile_v1", {p_school:school,p_profile:profile,p_bi:bi,p_disciplines:disciplines});
  if(error || !data || typeof data.status !== "string") return {status:"UNAVAILABLE"} as const;
  return data as ProfileResult;
}
