import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { readSmsJson } from "@/lib/klasse-connect/read-sms-json";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const flags = z.object({test:z.boolean(),manual:z.boolean(),finance:z.boolean(),automation:z.boolean()}).strict();
const mutation = z.object({school:z.string().uuid(),expected:flags,flags}).strict();
const reply = (status:number,data:object) => NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const featureAvailable = () => process.env.KLASSE_CONNECT_ENABLED === "true";

async function provision(school:string,actor:string,change?:z.infer<typeof mutation>) {
  const db = createServiceRoleClient() as unknown as SupabaseClient;
  const {data,error} = await db.rpc("klasse_connect_school_provisioning",{
    p_school:school,p_actor:actor,p_expected:change?.expected??null,p_flags:change?.flags??null
  });
  if(error) {
    if(error.code==="42501") return reply(403,{ok:false,error:"Sem acesso."});
    if(error.code==="40001") return reply(409,{ok:false,code:"PROVISIONING_CONFLICT",error:"A configuração mudou. Actualize e tente novamente."});
    if(error.code==="22023") return reply(400,{ok:false,error:"Configuração inválida."});
    return reply(503,{ok:false,error:"Configuração indisponível."});
  }
  if(!data) return reply(404,{ok:false,error:"Escola não encontrada."});
  return reply(200,{ok:true,data});
}
export async function GET(request:Request) {
  try {
    const auth = await requireSuperAdminRoute();
    if(!auth.ok) return auth.response;
    if(!featureAvailable()) return reply(503,{ok:false,error:"KLASSE Connect indisponível."});
    const school = z.string().uuid().safeParse(new URL(request.url).searchParams.get("school"));
    if(!school.success) return reply(400,{ok:false,error:"Escola inválida."});
    return await provision(school.data,auth.user.id);
  } catch { return reply(503,{ok:false,error:"Configuração indisponível."}); }
}
export async function POST(request:Request) {
  if(request.headers.get("origin")!==new URL(request.url).origin) return reply(403,{ok:false,error:"Origem inválida."});
  try {
    const auth=await requireSuperAdminRoute();
    if(!auth.ok) return auth.response;
    if(!featureAvailable()) return reply(503,{ok:false,error:"KLASSE Connect indisponível."});
    const body=await readSmsJson(request,2048);
    if(body.status!==200) return reply(body.status,{ok:false,error:body.error});
    const parsed=mutation.safeParse(body.value);
    if(!parsed.success) return reply(400,{ok:false,error:"Pedido inválido."});
    const d=parsed.data;
    // Global kill switches remain authoritative; disabling a school's capabilities remains possible.
    if(process.env.KLASSE_CONNECT_QUEUE_ENABLED!=="true" && Object.keys(d.flags).some(k=>d.flags[k as keyof typeof d.flags]&&!d.expected[k as keyof typeof d.expected]))
      return reply(409,{ok:false,error:"Envios indisponíveis na plataforma."});
    if(process.env.KLASSE_CONNECT_FINANCE_ENABLED!=="true" && d.flags.finance&&!d.expected.finance)
      return reply(409,{ok:false,error:"Cobranças SMS indisponíveis na plataforma."});
    if(process.env.KLASSE_CONNECT_AUTOMATIONS_ENABLED!=="true" &&
      ((d.flags.automation&&!d.expected.automation)||(d.flags.manual&&!d.expected.manual)))
      return reply(409,{ok:false,error:"Comunicações indisponíveis na plataforma."});
    return await provision(d.school,auth.user.id,d);
  } catch { return reply(503,{ok:false,error:"Configuração indisponível."}); }
}
