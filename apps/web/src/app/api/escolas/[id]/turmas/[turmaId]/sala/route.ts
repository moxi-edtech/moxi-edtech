import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { authorizeTurmasManage } from "@/lib/escola/disciplinas";

const BodySchema = z.object({
  sala: z.string().trim().min(1).nullable(),
});

// POST /api/escolas/[id]/turmas/[turmaId]/sala
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; turmaId: string }> }
) {
  const { id: escolaId, turmaId } = await params;
  const supabase = await createRouteClient();
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;
  if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

  const userEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, escolaId);
  if (!userEscolaId) {
    return NextResponse.json({ ok: false, error: "Permissão negada" }, { status: 403 });
  }

  const allowed = await authorizeTurmasManage(supabase as any, userEscolaId, user.id);
  if (!allowed.allowed) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });

  const parsed = BodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues?.[0]?.message || "Dados inválidos" },
      { status: 400 }
    );
  }

  if(parsed.data.sala){
    const {data:room,error:roomError}=await supabase.from("salas").select("id").eq("escola_id",userEscolaId).eq("nome",parsed.data.sala).limit(2);
    if(roomError||room?.length!==1)return NextResponse.json({ok:false,error:"Seleccione uma sala única da escola."},{status:409});
  }
  const { data,error } = await (supabase as any)
    .from("turmas")
    .update({ sala: parsed.data.sala })
    .eq("escola_id", userEscolaId)
    .eq("id", turmaId).select("id,sala").maybeSingle();

  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
  if(!data)return NextResponse.json({ok:false,error:"Turma não encontrada ou sem permissão."},{status:404});
  return NextResponse.json({ ok: true, item:data });
}
