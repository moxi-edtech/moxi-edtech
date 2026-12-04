import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { authorizeSupportSchool } from "./authorize-school";
import { schoolParamSchema } from "./report-contract";

const bucket="support-private";
const uuid=z.string().uuid();
const reply=(body:object,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const identity=z.object({school:schoolParamSchema.optional(),reporter:uuid.optional(),report:uuid});
const actionSchema=identity.extend({id:uuid,revision:z.number().int().nonnegative(),action:z.enum(["reply","reopen","read"]),body:z.string().trim().max(2000)}).strict();
type Identity=z.infer<typeof identity>;
async function scope(side:"school"|"operator",input:Identity) {
  if(side==="operator") {
    const auth=await requireSuperAdminRoute();if(!auth.ok)return {ok:false as const,response:auth.response};
    if(!uuid.safeParse(input.school).success||!input.reporter)return {ok:false as const,response:reply({ok:false},400)};
    return {ok:true as const,db:createServiceRoleClient() as unknown as SupabaseClient,school:input.school!,reporter:input.reporter,actor:auth.user.id};
  }
  const auth=await authorizeSupportSchool(input.school);if(!auth.ok)return auth;
  if(input.reporter&&input.reporter!==auth.user.id)return {ok:false as const,response:reply({ok:false},403)};
  return {ok:true as const,db:auth.db,school:auth.school,reporter:auth.user.id,actor:auth.user.id};
}
function parent(db:SupabaseClient,school:string,reporter:string,report:string) {
  return db.from("support_reports").select("id,status,revision").eq("escola_id",school).eq("reporter_id",reporter).eq("id",report).maybeSingle();
}
function messages(db:SupabaseClient,school:string,reporter:string,report:string) {
  return db.from("support_messages").select("id,side,kind,body,attachment_path,attachment_name,created_at").eq("escola_id",school).eq("reporter_id",reporter).eq("report_id",report);
}
const mimeOf=(b:Uint8Array)=>{
  if(b.length>=5&&b[0]===37&&b[1]===80&&b[2]===68&&b[3]===70&&b[4]===45)return "application/pdf";
  if(b.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v))return "image/png";
  if(b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255)return "image/jpeg";
  return null;
};
export async function getThread(request:Request,side:"school"|"operator") {
  try {
    const params=new URL(request.url).searchParams;
    const parsed=identity.safeParse({school:params.get("school")??undefined,reporter:params.get("reporter")??undefined,report:params.get("report")});
    if(!parsed.success)return reply({ok:false},400);
    const input=parsed.data,auth=await scope(side,input);if(!auth.ok)return auth.response;
    const ticket=await parent(auth.db,auth.school,auth.reporter,input.report);
    if(ticket.error)return reply({ok:false},503);
    if(!ticket.data)return reply({ok:false},404);
    const attachment=params.get("attachment");
    if(attachment) {
      if(!uuid.safeParse(attachment).success)return reply({ok:false},400);
      const m=await messages(auth.db,auth.school,auth.reporter,input.report).eq("id",attachment).maybeSingle();
      if(m.error||!m.data?.attachment_path)return reply({ok:false},404);
      const service=createServiceRoleClient() as unknown as SupabaseClient;
      const file=await service.storage.from(bucket).download(m.data.attachment_path);
      if(file.error||!file.data)return reply({ok:false},404);
      const filename=String(m.data.attachment_name??"anexo").replace(/[\r\n]/g,"");
      return new Response(file.data,{headers:{"Content-Type":"application/octet-stream","Content-Disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(filename),"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
    }
    const page=z.coerce.number().int().min(0).max(1000).safeParse(params.get("page")??"0");if(!page.success)return reply({ok:false},400);
    const size=30;
    const result=await messages(auth.db,auth.school,auth.reporter,input.report).order("created_at",{ascending:false}).order("id",{ascending:false}).range(page.data*size,page.data*size+size);
    if(result.error)return reply({ok:false},503);
    const rows=result.data??[];
    return reply({ok:true,ticket:ticket.data,more:rows.length>size,messages:rows.slice(0,size).reverse().map(({attachment_path,...m})=>({...m,has_attachment:!!attachment_path}))});
  } catch{return reply({ok:false},503);}
}
export async function postThread(request:Request,side:"school"|"operator") {
  try {
    if(request.headers.get("sec-fetch-site")==="cross-site")return reply({ok:false},403);
    const content=request.headers.get("content-type")??"";
    const size=Number(request.headers.get("content-length")??0);
    if(size>3300000)return reply({ok:false},413);
    let raw:unknown;let file:File|null=null;
    if(content.startsWith("multipart/form-data")) {
      const form=await request.formData();const value=form.get("payload"),attachment=form.get("attachment");
      if(typeof value!=="string"||value.length>8192||!(attachment instanceof File))return reply({ok:false},400);
      try{raw=JSON.parse(value);}catch{return reply({ok:false},400);}
      file=attachment;
    } else if(content.startsWith("application/json")) {
      const text=await request.text();if(text.length>8192)return reply({ok:false},413);
      try{raw=JSON.parse(text);}catch{return reply({ok:false},400);}
    } else return reply({ok:false},415);
    const parsed=actionSchema.safeParse(raw);if(!parsed.success)return reply({ok:false},400);
    const input=parsed.data,auth=await scope(side,input);if(!auth.ok)return auth.response;
    const ticket=await parent(auth.db,auth.school,auth.reporter,input.report);
    if(ticket.error)return reply({ok:false},503);
    if(!ticket.data)return reply({ok:false},404);
    if(input.action==="reopen"&&side!=="school")return reply({ok:false},403);
    if(file&&(input.action!=="reply"||file.size<1||file.size>3145728))return reply({ok:false},413);
    if(input.action!=="read"&&!input.body&&!file)return reply({ok:false},400);
    let path:string|null=null,name:string|null=null;
    const service=createServiceRoleClient() as unknown as SupabaseClient;
    if(file) {
      const bytes=new Uint8Array(await file.arrayBuffer());const mime=mimeOf(bytes);
      if(!mime||file.type!==mime)return reply({ok:false},415);
      name=file.name.replace(/[\x00-\x1f\x7f/\\]/g,"_").slice(0,120)||"anexo";
      path=[auth.school,auth.reporter,input.report,crypto.randomUUID()].join("/");
      const stored=await service.storage.from(bucket).upload(path,bytes,{contentType:mime,upsert:false});
      if(stored.error)return reply({ok:false},503);
      const reg=await service.from("support_pending_uploads").insert({path,escola_id:auth.school,reporter_id:auth.reporter,report_id:input.report,actor_id:auth.actor,name});
      if(reg.error){await service.storage.from(bucket).remove([path]);return reply({ok:false},503);}
    }
    const result=await auth.db.rpc("support_thread_action",{p_school:auth.school,p_reporter:auth.reporter,p_report:input.report,p_id:input.id,p_actor:auth.actor,p_side:side,p_action:input.action,p_body:input.body||"Anexo",p_revision:input.revision,p_attachment_path:path,p_attachment_name:name});
    if(path&&(result.data?.duplicate===true||["SUPPORT_CONFLICT","SUPPORT_RATE_LIMIT","SUPPORT_INVALID","SUPPORT_FORBIDDEN","SUPPORT_NOT_FOUND"].includes(result.error?.message??""))) {
      await service.from("support_pending_uploads").delete().eq("path",path);
      await service.storage.from(bucket).remove([path]);
    }
    if(result.error)return reply({ok:false},result.error.message==="SUPPORT_CONFLICT"?409:result.error.message==="SUPPORT_RATE_LIMIT"?429:result.error.code==="42501"?403:503);
    return reply({ok:true});
  } catch{return reply({ok:false},503);}
}
