import {NextResponse} from "next/server";
import {supabaseServerRole} from "@/lib/supabaseServerRole";
import {verifySchoolIntakeAccess} from "@/lib/crm/school-intake-access";
import {schoolIntakeCommand} from "@/lib/crm/school-intake";
import {intakeLogoPath,normalizeIntakeLogo,storeIntakeLogo,presentIntakeLogos} from "@/lib/crm/school-intake-logo";
export const dynamic="force-dynamic";
export const runtime="nodejs";
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
function rpcError(error:{code?:string}){
 return json({error:error.code==="40001"?"As informações mudaram. Actualize antes de guardar.":error.code==="P0001"?"Tente novamente mais tarde.":error.code==="42501"?"Solicite um novo link de acompanhamento à equipa KLASSE.":"Pedido indisponível."},error.code==="40001"?409:error.code==="P0001"?429:error.code==="P0002"?404:error.code==="42501"?403:400);
}
async function handle(req:Request,params:Promise<{token:string}>,write:boolean){
 const {token:rawToken}=await params,token=rawToken.toUpperCase();
 if(!/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(token))return json({error:"Pedido indisponível."},404);
 const verified=verifySchoolIntakeAccess(token,req.headers.get("x-school-intake-access"));
 const storage=supabaseServerRole(),db=storage as any;
 const args={p_token:token,p_verified:verified};
 const read=()=>db.rpc("crm_school_intake_token",args);
 const requestId=async()=>{
  const {data,error}=await db.from("onboarding_requests").select("id").eq("tracking_token",token).in("status",["pendente","em_configuracao"]).maybeSingle();
  return error?null:data?.id??null;
 };
 if(!write){
  const {data,error}=await read();
  if(error)return rpcError(error);
  const id=await requestId();
  if(!id)return json({error:"Pedido indisponível."},404);
  return json({...data,entries:await presentIntakeLogos(storage,data.entries??[],id,verified),can_upload_logo:verified});
 }
 const contentType=req.headers.get("content-type")?.split(";")[0];
 let body:unknown,file:File|null=null,action="keep";
 if(contentType==="multipart/form-data"){
  if(!verified)return json({error:"Solicite um novo link de acompanhamento à equipa KLASSE."},403);
  const length=Number(req.headers.get("content-length")??0);
  if(length>2*1024*1024+300_000)return json({error:"Ficheiro demasiado grande."},413);
  const form=await req.formData().catch(()=>null);
  if(!form)return json({error:"Pedido inválido."},400);
  const raw=form.get("command"),logo=form.get("logo");
  action=String(form.get("logo_action")??"keep");
  if(typeof raw!=="string"||raw.length>262144||!["keep","remove","replace"].includes(action)|| (action==="replace"?!(logo instanceof File):logo!==null))return json({error:"Pedido inválido."},400);
  try{body=JSON.parse(raw);}catch{return json({error:"Pedido inválido."},400);}
  if(logo instanceof File)file=logo;
 }else if(contentType==="application/json"){
  const raw=await req.text();if(raw.length>262144)return json({error:"Informações demasiado extensas."},413);
  try{body=JSON.parse(raw);}catch{return json({error:"Pedido inválido."},400);}
 }else return json({error:"Pedido inválido."},415);
 const p=schoolIntakeCommand.safeParse(body);
 if(!p.success)return json({error:p.error.issues[0]?.message??"Confira os dados."},400);
 if(contentType==="multipart/form-data"&&p.data.section!=="instituicao")return json({error:"Pedido inválido."},400);
 let submission:unknown=p.data.data,newPath:string|null=null;
 if(p.data.section==="instituicao"){
  // Check the capability, request state, rate limit and revision before touching Storage.
  const previous=await read();
  if(previous.error)return rpcError(previous.error);
  const entry=(previous.data?.entries??[]).find((v:any)=>v.section==="instituicao");
  if((entry?.revision??0)!==p.data.revision)return rpcError({code:"40001"});
  const id=await requestId();
  if(!id)return json({error:"Pedido indisponível."},404);
  let path=intakeLogoPath(entry?.data,id);
  if(action==="remove")path=null;
  if(file){
   let bytes:Buffer;
   try{bytes=await normalizeIntakeLogo(file);}catch(e){return json({error:(e as Error).message},400);}
   try{newPath=await storeIntakeLogo(storage,id,bytes);path=newPath;}catch{return json({error:"Não foi possível carregar o logótipo."},500);}
  }
  submission={...p.data.data,...(path?{logo_path:path}:{})};
 }
 const {data,error}=await db.rpc("crm_school_intake_token",{...args,p_section:p.data.section,p_revision:p.data.revision,p_data:submission});
 if(error){
  // Only remove a new object on definitive database rejection; preserve on ambiguous transport failures.
  if(newPath&&["40001","42501","22023","P0001","P0002"].includes(error.code))await storage.storage.from("onboarding").remove([newPath]).catch(()=>null);
  return rpcError(error);
 }
 return json(data);
}
export async function GET(req:Request,{params}:{params:Promise<{token:string}>}){return handle(req,params,false);}
export async function POST(req:Request,{params}:{params:Promise<{token:string}>}){return handle(req,params,true);}
