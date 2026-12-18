import { hasPedagogicalCapability } from "@/lib/institutional-access/authority.server";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { canManageEscolaResources } from "../../permissions";

const PatchSchema = z.object({
  nome: z.string().trim().min(1).max(120).optional(),
  expected_updated_at: z.string().datetime({offset:true}).nullable().optional(),
  sala: z.string().trim().max(120).nullable().optional(),
  capacidade_maxima: z.number().int().min(1).max(200).nullable().optional(),
});

export async function PATCH(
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

  const allowed = await canManageEscolaResources(supabase as any, userEscolaId, user.id);
  const pedagogical = !allowed && userEscolaId === escolaId && await hasPedagogicalCapability(supabase as any,userEscolaId,"classes.edit");
  if (!allowed && !pedagogical) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues?.[0]?.message || "Dados inválidos" },
      { status: 400 }
    );
  }

  if (pedagogical && parsed.data.expected_updated_at === undefined) return NextResponse.json({ok:false,error:"Actualize a turma antes de guardar."},{status:409});
  const updateData: any = {};
  if (pedagogical && parsed.data.nome !== undefined) updateData.nome=parsed.data.nome;
  if (parsed.data.sala !== undefined) updateData.sala = parsed.data.sala;
  if (parsed.data.capacidade_maxima !== undefined) updateData.capacidade_maxima = parsed.data.capacidade_maxima;

  if (Object.keys(updateData).length === 0) {
    return NextResponse.json({ ok: true, message: "Nada para atualizar" });
  }

  let mutation = (supabase as any)
    .from("turmas")
    .update(updateData)
    .eq("escola_id", userEscolaId)
    .eq("id", turmaId);
  if (pedagogical) mutation=parsed.data.expected_updated_at===null?mutation.is("updated_at",null):mutation.eq("updated_at",parsed.data.expected_updated_at);
  const {data,error}=await mutation.select("id,sala,updated_at").maybeSingle();

  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: error.code==="42501"?403:["PT409","40001","23514"].includes(error.code)?409:400 });
  if (!data) return NextResponse.json({ok:false,error:"Turma indisponível ou alterada. Actualize e tente novamente."},{status:409});
  return NextResponse.json({ ok: true, item:data });
}
