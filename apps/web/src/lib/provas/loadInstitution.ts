import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import type { provaAccess } from "./access";
import { safeLogoData, institutionLocation } from "./branding";

type AuthorizedAccess=Extract<Awaited<ReturnType<typeof provaAccess>>,{ok:true}>;
let insigniaPromise:Promise<string|null>|undefined;
function loadInsignia(){
 if(!insigniaPromise)insigniaPromise=(async()=>{
  try{
   const bytes=await readFile(join(process.cwd(),"public","insignia_med.png"))
    .catch(()=>readFile(join(process.cwd(),"apps/web/public/insignia_med.png")));
   const png=await sharp(bytes).resize(180,180,{fit:"inside",withoutEnlargement:true}).png().toBuffer();
   return safeLogoData("data:image/png;base64,"+png.toString("base64"));
  }catch{console.warn("[provas] national insignia unavailable");return null;}
 })().then(value=>{if(!value)insigniaPromise=undefined;return value;});
 return insigniaPromise;
}

/** The authorised proof context is required before this narrowly scoped CRM read.
 * Never expose onboarding details, or infer geography from a free-form address.
 */
export async function loadProvaInstitution(access:AuthorizedAccess){
 const insignia=await loadInsignia();
 try{
  const db=supabaseServerRole() as any;
  const {data,error}=await db.from("onboarding_requests")
   .select("escola_provincia,escola_municipio")
   .eq("escola_id",access.escolaId).eq("status","activo").eq("crm_intake_only",false).limit(2);
  if(error||data?.length!==1)return {insignia,provincia:null,municipio:null};
  return {insignia,...institutionLocation({provincia:data[0].escola_provincia,municipio:data[0].escola_municipio})};
 }catch{return {insignia,provincia:null,municipio:null};}
}
