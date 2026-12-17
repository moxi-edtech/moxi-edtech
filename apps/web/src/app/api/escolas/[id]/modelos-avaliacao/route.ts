import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { assertEscolaAccessAndPermissions } from "@/lib/api/assertEscolaAccessAndPermissions";
import { hasPedagogicalCapability, readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { applyKf2ListInvariants } from "@/lib/kf2";

const createSchema = z.object({
  nome: z.string().trim().min(1),
  componentes: z.record(z.any()).optional().default({}),
  tipo: z.enum(['trimestral', 'pap', 'estagio', 'isencao', 'final_unica']).optional(),
  regras: z.record(z.any()).optional().default({}),
  formula: z.record(z.any()).optional().default({}),
  is_default: z.boolean().optional().default(false),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: escolaId } = await context.params;
  try {
    const url = new URL(req.url);
    const tipo = url.searchParams.get("tipo");
    const limitParam = url.searchParams.get("limit");
    const limit = limitParam ? Number(limitParam) : undefined;
    const supabase = await createRouteClient();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const school = await resolveEscolaIdForUser(supabase as any, user.id, escolaId);
    const authority = school ? await readInstitutionalAuthority(supabase as any, school, user.id) : null;
    const exactPedagogical = authority?.membershipRole === "diretor_pedagogico";
    if (exactPedagogical && (!school || (tipo !== "trimestral") ||
        !await hasPedagogicalCapability(supabase as any, school, "academic.settings.manage", user.id))) {
      return NextResponse.json({ ok: false, error: "Sem permissão para consultar estes modelos." }, { status: 403 });
    }
    const access = exactPedagogical ? { ok: true as const, escolaId: school! } : await assertEscolaAccessAndPermissions({
      client: supabase as any,
      userId: user.id,
      requestedEscolaId: escolaId,
      requiredPermissions: ["configurar_escola"],
    });
    if (!access.ok) {
      return NextResponse.json(
        { ok: false, error: access.error, code: access.code },
        { status: access.status }
      );
    }

    let query = (supabase as any)
      .from("modelos_avaliacao")
      .select("id, nome, curso_id, componentes, tipo, regras, formula, is_default, created_at, updated_at")
      .eq("escola_id", access.escolaId);

    if (tipo) {
      if (!['trimestral','estagio','pap','isencao','final_unica'].includes(tipo)) return NextResponse.json({ ok: false, error: 'Tipo inválido.' }, { status: 400 });
      query = query.eq('tipo', tipo);
    }
    query = applyKf2ListInvariants(query, {
      limit,
      defaultLimit: limit ? undefined : 50,
      order: [
        { column: "updated_at", ascending: false },
        { column: "id", ascending: false },
      ],
    });

    const { data, error } = await query;
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    return NextResponse.json({ ok: true, data: data ?? [], next_cursor: null }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro inesperado";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: escolaId } = await context.params;
  try {
    const supabase = await createRouteClient();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const access = await assertEscolaAccessAndPermissions({
      client: supabase as any,
      userId: user.id,
      requestedEscolaId: escolaId,
      requiredPermissions: ["configurar_escola"],
    });
    if (!access.ok) {
      return NextResponse.json(
        { ok: false, error: access.error, code: access.code },
        { status: access.status }
      );
    }

    const body = await req.json().catch(() => ({}));
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      const msg = parsed.error.issues?.[0]?.message || "Dados inválidos";
      return NextResponse.json({ ok: false, error: msg }, { status: 400 });
    }

    const { data, error } = await (supabase as any).rpc("raa_create_model_v1", {
      p_escola: access.escolaId, p_nome: parsed.data.nome, p_tipo: parsed.data.tipo ?? 'trimestral',
      p_componentes: parsed.data.componentes, p_regras: parsed.data.regras,
      p_formula: parsed.data.formula, p_default: parsed.data.is_default,
    });
    if (error) return NextResponse.json({ ok: false, error: "Não foi possível criar o modelo de avaliação." }, { status: error.code === '42501' ? 403 : 409 });

    return NextResponse.json({ ok: true, data });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro inesperado";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
