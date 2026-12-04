import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
export const dynamic = "force-dynamic";
const reply = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const statuses = ["new", "in_progress", "resolved"] as const;
const pageSize = 25;
export async function GET(request: Request) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  const params = new URL(request.url).searchParams;
  const filters = z.object({ status: z.enum(["all", ...statuses]), page: z.coerce.number().int().min(0).max(1000) }).safeParse({ status: params.get("status") ?? "all", page: params.get("page") ?? "0" });
  if (!filters.success) return reply({ok:false},400);
  try {
    const db = createServiceRoleClient() as unknown as SupabaseClient;
    const { status,page } = filters.data;
    let query = db.from("support_reports").select("id,escola_id,reporter_id,operation,category,subject,correlation_id,http_status,note,created_at,status,revision").order("created_at", { ascending: false }).order("escola_id").order("reporter_id").order("id").range(page*pageSize,page*pageSize+pageSize);
    if(status !== "all") query=query.eq("status",status);
    const result=await query;
    if(result.error) return reply({ok:false},503);
    const items=(result.data??[]).slice(0,pageSize);
    const schoolIds=[...new Set(items.map(i=>i.escola_id))];
    const correlationIds=[...new Set(items.flatMap(i=>i.correlation_id?[i.correlation_id]:[]))];
    const [schools,incidents]=await Promise.all([
      schoolIds.length?db.from("escolas").select("id,nome").in("id",schoolIds):Promise.resolve({data:[],error:null}),
      correlationIds.length?db.from("support_incidents").select("escola_id,actor_id,correlation_id,operation,http_status,duration_ms,created_at").in("escola_id",schoolIds).in("correlation_id",correlationIds):Promise.resolve({data:[],error:null}),
    ]);
    if(schools.error||incidents.error)return reply({ok:false},503);
    const names=new Map<string,string>((schools.data??[]).map(i=>[i.id,i.nome] as const));
    const key=(school:string,user:string,correlation:string,operation:string)=>JSON.stringify([school,user,correlation,operation]);
    type Incident = { escola_id:string; actor_id:string; correlation_id:string; operation:string; http_status:number; duration_ms:number; created_at:string };
    const matches=new Map<string,Incident>((incidents.data??[]).map(i=>[key(i.escola_id,i.actor_id,i.correlation_id,i.operation),i as Incident] as const));
    return reply({ok:true,more:(result.data??[]).length>pageSize,items:items.map(i=>{
      const match=matches.get(key(i.escola_id,i.reporter_id,i.correlation_id,i.operation));
      return {...i,school_name:names.get(i.escola_id)??"Escola",incident:match?{http_status:match.http_status,duration_ms:match.duration_ms,created_at:match.created_at}:null};
    })});
  } catch {return reply({ok:false},503);}
}
const changeSchema=z.object({id:z.string().uuid(),school:z.string().uuid(),reporter:z.string().uuid(),revision:z.number().int().nonnegative(),status:z.enum(statuses)}).strict();
export async function PATCH(request:Request) {
  if(request.headers.get("sec-fetch-site")==="cross-site"||!request.headers.get("content-type")?.startsWith("application/json"))return reply({ok:false},403);
  const auth=await requireSuperAdminRoute();if(!auth.ok)return auth.response;
  const parsed=changeSchema.safeParse(await request.json().catch(()=>null));
  if(!parsed.success||parsed.data.status==="new")return reply({ok:false},400);
  const {id,school,reporter,revision,status}=parsed.data;
  const allowed=status==="resolved"?["in_progress"]:["new","resolved"];
  try {
    const db=createServiceRoleClient() as unknown as SupabaseClient;
    const result=await db.from("support_reports").update({status,revision:revision+1,updated_at:new Date().toISOString(),updated_by:auth.user.id}).eq("id",id).eq("escola_id",school).eq("reporter_id",reporter).eq("revision",revision).in("status",allowed).select("id").maybeSingle();
    if(result.error)return reply({ok:false},503);
    return result.data?reply({ok:true}):reply({ok:false},409);
  } catch {return reply({ok:false},503);}
}
