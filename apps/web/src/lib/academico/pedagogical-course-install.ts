import { z } from "zod";

export const officialCoursePresetKey=z.string().trim().min(1).max(80).regex(/^[a-z0-9_]+$/);
export const pedagogicalCourseInstallSchema=z.object({
  mode:z.literal("pedagogical_draft"),
  presetKey:officialCoursePresetKey,
  ano_letivo_id:z.string().uuid(),
  classes:z.array(z.string().trim().min(1).max(80)).min(1).max(13),
}).strict().refine(v=>new Set(v.classes).size===v.classes.length,{message:"Classes repetidas.",path:["classes"]});
export type PedagogicalCourseInstallRequest=z.infer<typeof pedagogicalCourseInstallSchema>;

export const officialCoursePreviewSchema=z.object({
  presetKey:officialCoursePresetKey,
  label:z.string().min(1),
  yearId:z.string().uuid(),
  classes:z.array(z.string().min(1)).min(1).max(13),
  subjects:z.array(z.object({id:z.string().uuid(),name:z.string().min(1),grade:z.string().min(1),hours:z.number().int().nonnegative()})).min(1).max(500),
}).refine(v=>new Set(v.classes).size===v.classes.length&&v.subjects.every(s=>v.classes.includes(s.grade)),{message:"Catálogo inconsistente."});
export type OfficialCoursePreview=z.infer<typeof officialCoursePreviewSchema>;
const installedSchema=z.object({ok:z.literal(true),offering_id:z.string().uuid(),ano_letivo_id:z.string().uuid(),presetKey:officialCoursePresetKey,applied:z.object({curso_id:z.string().uuid(),status:z.literal("draft")})});

export function confirmPedagogicalCourseInstall(value:unknown,request:PedagogicalCourseInstallRequest){
  const parsed=installedSchema.safeParse(value);
  return parsed.success&&parsed.data.ano_letivo_id===request.ano_letivo_id&&parsed.data.presetKey===request.presetKey?parsed.data:null;
}
export function preparePedagogicalCourseInstall(preview:OfficialCoursePreview,classes:readonly string[]){
  return pedagogicalCourseInstallSchema.safeParse({mode:"pedagogical_draft",presetKey:preview.presetKey,ano_letivo_id:preview.yearId,classes:[...classes]}).success&&classes.every(c=>preview.classes.includes(c))
    ? pedagogicalCourseInstallSchema.parse({mode:"pedagogical_draft",presetKey:preview.presetKey,ano_letivo_id:preview.yearId,classes:[...classes]}) : null;
}
export class PedagogicalCourseInstallError extends Error {
  constructor(message:string,readonly refreshRequired:boolean){super(message);}
}
const installPath=(school:string)=>"/api/escola/"+encodeURIComponent(school)+"/admin/curriculo/install-preset";
export async function fetchOfficialCoursePreview(school:string,preset:string,year:string,signal?:AbortSignal,request:typeof fetch=fetch){
  const query=new URLSearchParams({presetKey:preset,ano_letivo_id:year});
  const res=await request(installPath(school)+"?"+query.toString(),{cache:"no-store",signal});
  const json=await res.json().catch(()=>null);
  const parsed=officialCoursePreviewSchema.safeParse(json?.data);
  if(!res.ok||json?.ok!==true||!parsed.success||parsed.data.presetKey!==preset||parsed.data.yearId!==year)
    throw new Error(typeof json?.error==="string"&&!res.ok?json.error:"Não foi possível confirmar o modelo curricular.");
  return parsed.data;
}
export async function installPedagogicalCourse(school:string,payload:PedagogicalCourseInstallRequest,request:typeof fetch=fetch){
  let res:Response;
  try{res=await request(installPath(school),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload),cache:"no-store"});}
  catch{throw new PedagogicalCourseInstallError("Não foi possível confirmar a instalação. Actualize a lista de cursos antes de repetir.",true);}
  const json=await res.json().catch(()=>null);
  const result=confirmPedagogicalCourseInstall(json,payload);
  if(!res.ok||!result){
    const uncertain=res.ok||res.status>=500;
    throw new PedagogicalCourseInstallError(uncertain?"Não foi possível confirmar a instalação. Actualize a lista de cursos antes de repetir.":typeof json?.error==="string"?json.error:"Não foi possível instalar o curso.",uncertain||[401,403,409].includes(res.status));
  }
  return result;
}
