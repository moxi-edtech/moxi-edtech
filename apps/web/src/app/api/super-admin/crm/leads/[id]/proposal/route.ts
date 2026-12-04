import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";

export const dynamic="force-dynamic";
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const types:Record<string,string>={"application/pdf":"pdf","image/png":"png","image/jpeg":"jpg","image/webp":"webp"};
function validMagic(bytes:Uint8Array,type:string){
  const ascii=(start:number,end:number)=>String.fromCharCode(...bytes.slice(start,end));
  return type==="application/pdf"?ascii(0,5)==="%PDF-":type==="image/png"?[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n):type==="image/jpeg"?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:type==="image/webp"?ascii(0,4)==="RIFF"&&ascii(8,12)==="WEBP":false;
}
export async function GET(req:Request,{params}:{params:Promise<{id:string}>}){
  const auth=await requireCrmRoute();
  if(!auth.ok) return auth.response;
  if(auth.area!=="admin") return json({error:"Sem permissão."},403);
  const {id}=await params;
  if(!z.string().uuid().safeParse(id).success) return json({error:"Escola inválida."},400);
  const db=auth.supabase as any;
  const version=new URL(req.url).searchParams.get("version");
  if(version&&!z.string().uuid().safeParse(version).success) return json({error:"Proposta inválida."},400);
  const result=version
    ? await db.from("crm_proposal_versions").select("snapshot").eq("crm_lead_id",id).eq("id",version).maybeSingle()
    : await db.from("crm_leads").select("proposal_file_path,proposal_file_name").eq("id",id).maybeSingle();
  if(result.error) return json({error:"Não foi possível abrir o documento."},500);
  const data=version?result.data?.snapshot:result.data;
  const path=data?.proposal_file_path;
  if(typeof path!=="string"||!path.startsWith("crm-leads/")||path.split("/")[2]!==id) return json({error:"Sem proposta anexada."},404);
  const signed=await auth.supabase.storage.from("onboarding").createSignedUrl(path,60,{download:data.proposal_file_name||true});
  if(signed.error) return json({error:"Não foi possível abrir o documento."},500);
  return json({url:signed.data.signedUrl});
}
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
  const auth=await requireCrmRoute();
  if(!auth.ok) return auth.response;
  if(auth.area!=="admin") return json({error:"Sem permissão."},403);
  const {id}=await params;
  if(!z.string().uuid().safeParse(id).success) return json({error:"Escola inválida."},400);
  const len=Number(req.headers.get("content-length")||0);
  if(len>4.2*1024*1024) return json({error:"Limite de 4 MB."},413);
  const form=await req.formData().catch(()=>null);
  const file=form?.get("file");
  const expected=z.string().datetime({offset:true}).nullable().safeParse(form?.get("updated_at")||null);
  if(!(file instanceof File)||!expected.success||!types[file.type]||file.size<=0||file.size>4*1024*1024||!file.name||file.name.length>240) return json({error:"Use PDF, PNG, JPG ou WEBP até 4 MB."},400);
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(!validMagic(bytes,file.type)) return json({error:"Formato do ficheiro inválido."},400);
  const db=auth.supabase as any;
  const lead=await db.from("crm_leads").select("id,updated_at,onboarding_request_id,converted_at,archived_at").eq("id",id).maybeSingle();
  if(lead.error) return json({error:"Não foi possível confirmar a ficha."},500);
  if(!lead.data) return json({error:"Escola não encontrada."},404);
  if(lead.data.archived_at||lead.data.converted_at||lead.data.updated_at!==expected.data) return json({error:"A ficha mudou. Actualize antes de continuar."},409);
  if(lead.data.onboarding_request_id){
    const link=await db.from("onboarding_requests").select("id").eq("id",lead.data.onboarding_request_id).eq("crm_lead_id",id).eq("crm_intake_only",true).in("status",["pendente","em_configuracao"]).maybeSingle();
    if(link.error)return json({error:"Não foi possível confirmar o pedido."},500);
    if(!link.data)return json({error:"A ficha mudou. Actualize antes de continuar."},409);
  }
  const path=`crm-leads/internal/${id}/${crypto.randomUUID()}.${types[file.type]}`;
  const upload=await auth.supabase.storage.from("onboarding").upload(path,bytes,{contentType:file.type,upsert:false});
  if(upload.error) return json({error:"Não foi possível anexar a proposta."},500);
  const result=await db.rpc("crm_commercial_command",{p_id:id,p_expected:expected.data,p_action:"attach",p_data:{path,name:file.name}});
  // Preserve previous attachments; orphaned uploads are private and can be reconciled separately.
  if(result.error) return json({error:"Não foi possível associar a proposta. Actualize a ficha."},result.error.code==="40001"?409:500);
  return json({ok:true});
}
