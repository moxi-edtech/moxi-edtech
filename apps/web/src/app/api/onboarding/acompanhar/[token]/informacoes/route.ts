import {NextResponse} from "next/server";
import {supabaseServerRole} from "@/lib/supabaseServerRole";
import {schoolIntakeCommand} from "@/lib/crm/school-intake";
export const dynamic="force-dynamic";
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
async function handle(req:Request,params:Promise<{token:string}>,write:boolean){
 const {token}=await params;
 if(!/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(token))return json({error:"Pedido indisponível."},404);
 let args:Record<string,unknown>={p_token:token};
 if(write){
  if(req.headers.get("content-type")?.split(";")[0]!=="application/json")return json({error:"Pedido inválido."},415);
  const raw=await req.text();if(raw.length>262144)return json({error:"Informações demasiado extensas."},413);
  let body:unknown;try{body=JSON.parse(raw);}catch{return json({error:"Pedido inválido."},400);}
  const p=schoolIntakeCommand.safeParse(body);if(!p.success)return json({error:p.error.issues[0]?.message??"Confira os dados."},400);
  args={...args,p_section:p.data.section,p_revision:p.data.revision,p_data:p.data.data};
 }
 const {data,error}=await (supabaseServerRole() as any).rpc("crm_school_intake_token",args);
 if(error)return json({error:error.code==="40001"?"As informações mudaram. Actualize antes de guardar.":error.code==="P0001"?"Tente novamente mais tarde.":"Pedido indisponível."},error.code==="40001"?409:error.code==="P0001"?429:error.code==="P0002"?404:400);
 return json(data);
}
export async function GET(req:Request,{params}:{params:Promise<{token:string}>}){return handle(req,params,false);}
export async function POST(req:Request,{params}:{params:Promise<{token:string}>}){return handle(req,params,true);}
