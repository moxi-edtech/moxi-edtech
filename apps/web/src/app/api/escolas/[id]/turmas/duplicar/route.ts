import { NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { canManageEscolaResources } from "../../permissions";
import { AcademicYearContextError, resolveAcademicYearContext } from "@/lib/academic-year/context";

const schema = z.object({
  ano_letivo_id: z.string().uuid(),
  turmas: z.array(z.object({
    origem_id: z.string().uuid(),
    nome: z.string().trim().min(1).max(120),
    codigo: z.string().trim().min(1).max(80),
    letra: z.string().trim().regex(/^[A-Z]{1,3}$/),
  })).min(1).max(26),
}).strict();

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const supabase = await createRouteClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado." }, { status: 401 });
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, id);
    if (!escolaId || escolaId !== id || !await canManageEscolaResources(supabase as any, escolaId, user.id))
      return NextResponse.json({ ok: false, error: "Sem permissão." }, { status: 403 });
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ ok: false, error: "Confira os nomes, códigos e designações." }, { status: 400 });
    const year = await resolveAcademicYearContext(supabase as any, { userId: user.id, requestedAcademicYearId: parsed.data.ano_letivo_id, operation: "WRITE" });
    if (year.anoLetivoId !== parsed.data.ano_letivo_id) return NextResponse.json({ ok: false, error: "Seleccione o ano lectivo activo." }, { status: 422 });
    const { data, error } = await (supabase as any).rpc("duplicar_turmas_selectivas_v1", {
      p_escola_id: escolaId, p_ano_letivo_id: year.anoLetivoId, p_turmas: parsed.data.turmas,
    });
    if (error) {
      const status = error.code === "42501" ? 403 : ["23505","40001"].includes(error.code) ? 409 : ["23514","22023"].includes(error.code) ? 422 : 500;
      return NextResponse.json({ ok: false, error: status === 500 ? "Não foi possível duplicar as turmas." : error.message }, { status });
    }
    return NextResponse.json(data);
  } catch (error) {
    if (error instanceof AcademicYearContextError) return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
    return NextResponse.json({ ok: false, error: "Não foi possível duplicar as turmas." }, { status: 500 });
  }
}
