import "server-only";
import { INSIGNIA_MED_DATA } from "./insignia-med";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import type { provaAccess } from "./access";
import { safeLogoData, institutionLocation } from "./branding";

type AuthorizedAccess=Extract<Awaited<ReturnType<typeof provaAccess>>,{ok:true}>;
/** The authorised proof context is required before this narrowly scoped CRM read.
 * Never expose onboarding details, or infer geography from a free-form address.
 */
export async function loadProvaInstitution(access:AuthorizedAccess){
 const insignia=safeLogoData(INSIGNIA_MED_DATA);
 try{
  const db=supabaseServerRole() as any;
  const {data,error}=await db.from("onboarding_requests")
   .select("escola_provincia,escola_municipio")
   .eq("escola_id",access.escolaId).eq("status","activo").eq("crm_intake_only",false).limit(2);
  if(error||data?.length!==1)return {insignia,provincia:null,municipio:null};
  return {insignia,...institutionLocation({provincia:data[0].escola_provincia,municipio:data[0].escola_municipio})};
 }catch{return {insignia,provincia:null,municipio:null};}
}
