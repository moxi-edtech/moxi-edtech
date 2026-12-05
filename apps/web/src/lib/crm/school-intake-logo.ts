import "server-only";
import { randomUUID } from "node:crypto";
import { supabaseServerRole } from "@/lib/supabaseServerRole";

import {intakeLogoPath} from "./school-intake-image";
export {normalizeIntakeLogo,intakeLogoPath} from "./school-intake-image";
type Storage = Pick<ReturnType<typeof supabaseServerRole>, "storage">;

export async function storeIntakeLogo(storage:Storage,id:string,bytes:Buffer){
  const path=id+"/logo/"+randomUUID()+".png";
  const {error}=await storage.storage.from("onboarding").upload(path,bytes,{contentType:"image/png",upsert:false});
  if(error)throw Error("Não foi possível carregar o logótipo.");
  return path;
}

export async function presentIntakeLogos(storage:Storage,entries:any[],id:string,canPreview:boolean){
  return Promise.all(entries.map(async entry=>{
    if(entry.section!=="instituicao"||!entry.data||typeof entry.data!=="object")return entry;
    const {logo_path,...data}=entry.data;
    const path=intakeLogoPath(entry.data,id);
    const preview=canPreview&&path?await storage.storage.from("onboarding").createSignedUrl(path,900):null;
    return {...entry,data,has_logo:canPreview&&!!path,logo_preview:preview?.data?.signedUrl??null};
  }));
}

// Called only after a successful super-admin provisioning RPC. An active request is
// immutable through the school intake RPC. Existing school branding always wins.
export async function applyApprovedIntakeLogo(requestId:string,schoolId:string):Promise<{ok:boolean;status:string}>{
  try {
    const storage=supabaseServerRole(),db=storage as any;
    const {data:request,error:requestError}=await db.from("onboarding_requests").select("id,escola_id,status").eq("id",requestId).eq("escola_id",schoolId).eq("status","activo").maybeSingle();
    if(requestError||!request)return {ok:false,status:"pending"};
    const {data:entry,error}=await db.from("crm_school_intake").select("data,status").eq("onboarding_id",requestId).eq("section","instituicao").maybeSingle();
    if(error)return {ok:false,status:"pending"};
    const path=entry?.status==="aprovado"?intakeLogoPath(entry.data,requestId):null;
    if(!path)return {ok:true,status:"not_requested"};
    const school=await storage.from("escolas").select("logo_url").eq("id",schoolId).maybeSingle();
    if(school.error||!school.data)return {ok:false,status:"pending"};
    if(school.data.logo_url)return {ok:true,status:"preserved"};
    const source=await storage.storage.from("onboarding").download(path);
    if(source.error||!source.data)return {ok:false,status:"pending"};
    const destination="escolas/"+schoolId+"/logo/onboarding-"+path.slice(path.lastIndexOf("/")+1);
    const bucket=storage.storage.from("school-branding");
    // Unique immutable source; repeated attempts write the same verified bytes.
    const upload=await bucket.upload(destination,source.data,{contentType:"image/png",upsert:true});
    if(upload.error)return {ok:false,status:"pending"};
    const url=bucket.getPublicUrl(destination).data.publicUrl;
    const patch=storage.from("escolas").update({logo_url:url}).eq("id",schoolId);
    const updated=await (school.data.logo_url===null?patch.is("logo_url",null):patch.eq("logo_url",school.data.logo_url)).select("id").maybeSingle();
    if(updated.error)return {ok:false,status:"pending"};
    return {ok:true,status:updated.data?"applied":"preserved"};
  }catch{return {ok:false,status:"pending"};}
}
