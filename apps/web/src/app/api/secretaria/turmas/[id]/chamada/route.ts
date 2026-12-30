import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import type { Database } from "~types/supabase";

const confirm = z.object({ revision: z.string().regex(/^[a-f0-9]{32}$/) }).strict();
const reply = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});
type Context = { params: Promise<{ id: string }> };

async function run(context: Context, revision?: string) {
  const turma = z.string().uuid().safeParse((await context.params).id);
  if (!turma.success) return reply({ ok:false,error:"Turma inválida." },400);
  const db = await supabaseServerTyped<Database>();
  const { data:{ user } } = await db.auth.getUser();
  if (!user) return reply({ ok:false,error:"Inicie sessão novamente." },401);
  const school = await resolveEscolaIdForUser(db,user.id);
  if (!school) return reply({ ok:false,error:"Sem permissão para reordenar a chamada." },403);

  const {data,error} = await (db as any).rpc("turma_reordenar_chamada_v1",{
    p_escola_id:school,p_turma_id:turma.data,p_mode:revision?"apply":"preview",p_revision:revision??null,
  });
  if (error) {
    if (error.code==="42501") return reply({ok:false,error:"Sem permissão para reordenar esta turma."},403);
    if (["PT409","40001","55P03","40P01"].includes(error.code))
      return reply({ok:false,error:"A turma mudou. Actualize a prévia antes de confirmar."},409);
    if (error.message?.includes("ROLL_TOO_LARGE"))
      return reply({ok:false,error:"Esta turma excede o limite de 200 alunos para reordenar."},409);
    return reply({ok:false,error:"Não foi possível reordenar a chamada."},503);
  }
  return data?.ok===true?reply(data):reply({ok:false,error:"Não foi possível confirmar a chamada."},503);
}

export async function GET(_request: Request, context: Context) { return run(context); }
export async function POST(request: Request, context: Context) {
  const parsed=confirm.safeParse(await request.json().catch(()=>null));
  if(!parsed.success)return reply({ok:false,error:"Actualize a prévia antes de confirmar."},400);
  return run(context,parsed.data.revision);
}
