import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { canManageEscolaResources } from "../../../permissions";

const payloadSchema = z.object({
  override: z.boolean(),
  tipo: z.enum(['trimestral','estagio','pap','isencao','final_unica']).default('trimestral'),
  modelo_id: z.string().uuid().nullable().optional(),
});

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string; cursoId: string }> }
) {
  const { id: escolaId, cursoId } = await context.params;
  const supabase = await createRouteClient();
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;
  if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

  const userEscolaId = await resolveEscolaIdForUser(supabase, user.id, escolaId);
  if (!userEscolaId) {
    return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
  }

  const allowed = await canManageEscolaResources(supabase, userEscolaId, user.id);
  if (!allowed) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });

  const { data: course } = await supabase.from("cursos").select("id").eq("escola_id", userEscolaId).eq("id", cursoId).maybeSingle();
  if (!course) return NextResponse.json({ ok: false, error: "Curso não encontrado." }, { status: 404 });
  const { data: config } = await supabase
    .from("configuracoes_escola")
    .select("modelo_avaliacao")
    .eq("escola_id", userEscolaId)
    .maybeSingle();

  const { data: modelos, error: modelosError } = await supabase
    .from("modelos_avaliacao")
    .select("id, nome, curso_id, tipo, formula, regras, componentes, is_default")
    .eq("escola_id", userEscolaId)
    .or(`curso_id.is.null,curso_id.eq.${cursoId}`)
    .order("updated_at", { ascending: false });

  if (modelosError) {
    return NextResponse.json({ ok: false, error: modelosError.message }, { status: 400 });
  }

  const types = ['trimestral','estagio','pap','isencao','final_unica'] as const;
  const defaults_by_type = Object.fromEntries(types.map(tipo => {
    const candidates = (modelos ?? []).filter(m => m.tipo === tipo);
    const school = candidates.filter(m => !m.curso_id);
    const configured = tipo === 'trimestral' ? school.find(m => m.id === config?.modelo_avaliacao || m.nome === config?.modelo_avaliacao) : null;
    return [tipo, { global_default: configured ?? school.find(m => m.is_default) ?? null,
      course_default: candidates.find(m => m.curso_id === cursoId && m.is_default) ?? null,
      modelos: candidates }];
  }));
  return NextResponse.json({ ok: true, data: {
    ...defaults_by_type.trimestral, defaults_by_type,
  } });

}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string; cursoId: string }> }
) {
  const { id: escolaId, cursoId } = await context.params;
  const supabase = await createRouteClient();
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;
  if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

  const userEscolaId = await resolveEscolaIdForUser(supabase, user.id, escolaId);
  if (!userEscolaId) {
    return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
  }

  const allowed = await canManageEscolaResources(supabase, userEscolaId, user.id);
  if (!allowed) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });

  const body = await req.json().catch(() => null);
  const parsed = payloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Dados inválidos." }, { status: 400 });
  }

  const { override, modelo_id: modeloId, tipo } = parsed.data;
  if (override && !modeloId) return NextResponse.json({ ok: false, error: "Seleccione um modelo." }, { status: 400 });
  const { data, error } = await (supabase as any).rpc("raa_set_model_default_v1", {
    p_escola: userEscolaId, p_curso: cursoId, p_tipo: tipo, p_modelo: override ? modeloId : null,
  });
  if (error) return NextResponse.json({ ok: false, error: "Não foi possível actualizar o modelo deste tipo." }, { status: error.code === '42501' ? 403 : 409 });
  return NextResponse.json({ ok: true, data: { course_default_id: data, tipo } });
}
