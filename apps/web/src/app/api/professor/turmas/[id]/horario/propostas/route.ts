import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveAcademicYearContext, AcademicYearContextError } from "@/lib/academic-year/context";

import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const uuid = z.string().uuid();
const stamp = z.string().datetime({ offset: true });
const write = z.discriminatedUnion("action", [
  z.object({ action: z.literal("submit"), id: uuid, versionId: uuid, publishedAt: stamp, message: z.string().trim().min(10).max(1500) }).strict(),
  z.object({ action: z.literal("decide"), id: uuid, decision: z.enum(["accepted","rejected"]), message: z.string().trim().min(3).max(1500) }).strict(),
]);
const reply = (body: object, status = 200) => NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
async function handle(req: Request, ctx: {params: Promise<{id:string}>}, mutation: boolean) {
  try {
    const db = await supabaseServerTyped<any>();
    const { data: auth, error: authError } = await db.auth.getUser();
    if (authError || !auth.user) return reply({ok:false,error:"Não autenticado"},401);
    const query = new URL(req.url).searchParams;
    const escola = query.get("escola_id"), ano = query.get("ano_letivo_id");
    const turma = uuid.safeParse((await ctx.params).id);
    if (!escola || !ano || !uuid.safeParse(ano).success || !turma.success) return reply({ok:false,error:"Contexto inválido"},400);
    const escolaId = await resolveEscolaIdForUser(db,auth.user.id,escola);
    if (!escolaId) return reply({ok:false,error:"Sem permissão."},403);
    const year = await resolveAcademicYearContext(db,{userId:auth.user.id,requestedEscolaId:escolaId,requestedAcademicYearId:ano,operation:mutation?"WRITE":"READ"});
    if (year.status!=="ACTIVE" || year.warnings?.length) return reply({ok:false,error:"Ano lectivo indisponível"},409);
    const args: Record<string,unknown> = {p_escola_id:year.escolaId,p_ano_letivo_id:year.anoLetivoId,p_turma_id:turma.data,p_action:"list"};
    if (mutation) {
      const parsed = write.safeParse(await req.json().catch(()=>null));
      if (!parsed.success) return reply({ok:false,error:"Proposta inválida"},400);
      const v=parsed.data;
      Object.assign(args,{p_action:v.action,p_request_id:v.id,p_message:v.message});
      if(v.action==="submit") Object.assign(args,{p_version_id:v.versionId,p_published_at:v.publishedAt});
      else Object.assign(args,{p_decision:v.decision});
    } else if(query.has("before") || query.has("cursor")) {
      const before=stamp.safeParse(query.get("before")), cursor=uuid.safeParse(query.get("cursor"));
      if(!before.success || !cursor.success)return reply({ok:false,error:"Cursor inválido"},400);
      Object.assign(args,{p_before:before.data,p_request_id:cursor.data});
    }
    const {data,error}=await db.rpc("class_timetable_proposals",args);
    if(error) {
      const status=error.code==="42501"?403:error.code==="P0002"?404:error.code==="40001"||error.code==="PT409"||error.code==="23514"?409:error.code==="22023"?400:500;
      return reply({ok:false,error:status===409?"O horário ou a proposta mudou. Actualize antes de continuar.":status===403?"Sem permissão.":"Não foi possível concluir a operação."},status);
    }
    return reply({ok:true,...data});
  }catch(e){
    if(e instanceof AcademicYearContextError)return reply({ok:false,error:e.message},e.status);
    return reply({ok:false,error:"Não foi possível consultar ou registar as propostas."},500);
  }
}
export function GET(req:Request,ctx:{params:Promise<{id:string}>}) {return handle(req,ctx,false);}
export function POST(req:Request,ctx:{params:Promise<{id:string}>}) {return handle(req,ctx,true);}
