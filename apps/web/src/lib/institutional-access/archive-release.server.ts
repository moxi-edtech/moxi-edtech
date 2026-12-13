import "server-only";
import type {SupabaseClient} from "@supabase/supabase-js";
import type {InstitutionalAuthority} from "./authority-contract";
export async function canUsePedagogicalArchive(db:SupabaseClient,authority:InstitutionalAuthority|null,schoolId:string){
 if(process.env.KLASSE_INSTITUTIONAL_PORTAL!=="true"||process.env.KLASSE_PEDAGOGICAL_ARCHIVE_ENABLED!=="true"||
  authority?.membershipRole!=="diretor_pedagogico"||authority.schoolId!==schoolId||
  !authority.capabilities.includes("classes.read")||!authority.capabilities.includes("documents.academic.read"))return false;
 try{const {data,error}=await db.rpc("klasse_pedagogical_archive_allowed_v1",{p_school:schoolId});return !error&&data===true;}catch{return false;}
}
