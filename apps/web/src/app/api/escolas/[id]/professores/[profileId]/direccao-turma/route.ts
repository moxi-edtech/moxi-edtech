import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
const reply = (body: object,status=200) => NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
export async function GET(req: Request, ctx: {params: Promise<{id:string;profileId:string}>}) {
  try {
    const {id,profileId}=await ctx.params;
    const db=await supabaseServerTyped<any>();
    const {data:auth,error:authError}=await db.auth.getUser();
    if(authError||!auth.user)return reply({ok:false,error:"Não autenticado"},401);
    const school=await resolveEscolaIdForUser(db,auth.user.id,id);
    if(!school)return reply({ok:false,error:"Sem permissão"},403);
    const params=new URL(req.url).searchParams;
    const q=(params.get("q")??"").trim(),offset=Number(params.get("offset")??0);
    if(!z.string().uuid().safeParse(profileId).success||q.length>100||!Number.isInteger(offset)||offset<0||offset>100000)return reply({ok:false,error:"Pesquisa inválida"},400);
    const {data,error}=await db.rpc("list_teacher_class_direction",{p_escola_id:school,p_profile_id:profileId,p_query:q,p_offset:offset});
    if(error)return reply({ok:false,error:error.code==="42501"?"Sem permissão":"Não foi possível consultar a direcção de turma."},error.code==="42501"?403:error.code==="P0002"?404:503);
    return reply({ok:true,...data});
  }catch{return reply({ok:false,error:"Não foi possível consultar a direcção de turma."},500);}
}
