import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { authorizeEscolaAction } from "@/lib/escola/disciplinas";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";

export const dynamic = "force-dynamic";

const StaffPermissions = ["criar_matricula", "gerenciar_turmas", "configurar_escola"];

const CreateSchema = z.object({
  balcao_reopen: z.literal(true).optional(),
  ano_letivo_id: z.string().uuid().optional(),
  ano_letivo: z.coerce.number().int().min(2000).max(2100),
  data_inicio: z.string().datetime(),
  data_fim: z.string().datetime(),
  ativa: z.boolean().optional().default(true),
  observacao: z.string().trim().max(500).optional().nullable(),
});

const PatchSchema = z.object({
  balcao_reopen: z.literal(true).optional(),
  ano_letivo_id: z.string().uuid().optional(),
  expected_updated_at: z.string().datetime().optional(),
  id: z.string().uuid(),
  ano_letivo: z.coerce.number().int().min(2000).max(2100).optional(),
  data_inicio: z.string().datetime().optional(),
  data_fim: z.string().datetime().optional(),
  ativa: z.boolean().optional(),
  observacao: z.string().trim().max(500).optional().nullable(),
});

const DeleteSchema = z.object({
  id: z.string().uuid(),
});

class IntakePolicyError extends Error {
  readonly status = 409;
}
class WindowPermissionError extends Error {
  readonly status = 403;
}

async function requireAccess(req: Request) {
  const supabase = await supabaseServerTyped();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false as const, response: NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }) };
  }

  const { searchParams } = new URL(req.url);
  const requestedEscolaId = searchParams.get("escolaId") || searchParams.get("escola_id") || null;
  const escolaId = await resolveEscolaIdForUser(supabase, user.id, requestedEscolaId);
  if (!escolaId) {
    return { ok: false as const, response: NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 400 }) };
  }

  const authz = await authorizeEscolaAction(supabase as any, escolaId, user.id, StaffPermissions);
  if (!authz.allowed) {
    return { ok: false as const, response: NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 }) };
  }

  return { ok: true as const, supabase, escolaId, userId: user.id };
}

function assertWindowDates(dataInicio: string, dataFim: string) {
  const inicio = new Date(dataInicio);
  const fim = new Date(dataFim);
  if (!Number.isFinite(inicio.getTime()) || !Number.isFinite(fim.getTime())) {
    throw new IntakePolicyError("Datas inválidas.");
  }
  if (fim <= inicio) {
    throw new IntakePolicyError("A data final precisa ser posterior à data inicial.");
  }
}

async function writeWindow(access: {supabase: any; escolaId: string}, action: string, payload: Record<string, unknown>, expected?: string) {
  const {data,error}=await access.supabase.rpc("klasse_governance_write_v1", {
    p_escola_id:access.escolaId,p_action:action,p_payload:payload,p_expected:expected ?? null,
  });
  if(error||!data?.ok){
    const status=error?.code==="42501"?403:["PT409","40001","23505"].includes(error?.code)?409:
      ["22023","22P02","22007","22008","23514"].includes(error?.code)?400:503;
    return NextResponse.json({ok:false,error:status===403?"Sem autorização para esta operação.":
      status===409?"A janela ou os requisitos mudaram. Actualize e confirme a preparação do ano.":
      status===400?"Confirme o ano, as datas e a justificação.":"Não foi possível guardar a janela."},{status});
  }
  return NextResponse.json(data);
}

export async function GET(req: Request) {
  try {
    const access = await requireAccess(req);
    if (!access.ok) return access.response;

    const [{ data: janelas, error: janelasError }, { data: anos, error: anosError }] = await Promise.all([
      (access.supabase as any)
        .from("rematricula_janelas")
        .select("id, escola_id, ano_letivo, data_inicio, data_fim, ativa, observacao, created_at, updated_at")
        .eq("escola_id", access.escolaId)
        .order("ano_letivo", { ascending: false })
        .order("data_inicio", { ascending: false }),
      access.supabase
        .from("anos_letivos")
        .select("id, ano, data_inicio, data_fim, ativo")
        .eq("escola_id", access.escolaId)
        .order("ano", { ascending: false })
        .limit(50),
    ]);

    if (janelasError) throw janelasError;
    if (anosError) throw anosError;

    const canRecover = !(await requireRoleInSchool({
      supabase: access.supabase,
      escolaId: access.escolaId,
      roles: ["admin", "admin_escola", "staff_admin", "admin_secretaria", "diretor"],
    })).error;
    return NextResponse.json({ ok: true, items: janelas ?? [], anos: anos ?? [], can_reopen: canRecover });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro interno";
    return NextResponse.json({ ok: false, error: message }, { status: err instanceof IntakePolicyError || err instanceof WindowPermissionError ? err.status : 500 });
  }
}

export async function POST(req: Request) {
  try {
    const access = await requireAccess(req);
    if (!access.ok) return access.response;

    const parsed = CreateSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos" }, { status: 400 });
    }

    assertWindowDates(parsed.data.data_inicio, parsed.data.data_fim);
    if (parsed.data.ativa && Date.parse(parsed.data.data_fim) <= Date.now()) throw new IntakePolicyError("Defina uma data final futura para activar a janela.");

    return writeWindow(access,"window_create",parsed.data);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro interno";
    return NextResponse.json({ ok: false, error: message }, { status: err instanceof IntakePolicyError || err instanceof WindowPermissionError ? err.status : 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const access = await requireAccess(req);
    if (!access.ok) return access.response;

    const parsed = PatchSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos" }, { status: 400 });
    }

    if (parsed.data.data_inicio && parsed.data.data_fim) {
      assertWindowDates(parsed.data.data_inicio, parsed.data.data_fim);
    }

    let existingWindow: { id: string; ano_letivo: number; ativa: boolean; data_inicio: string; data_fim: string; observacao: string | null; updated_at: string } | null = null;
    {
      const { data: currentWindow, error: currentWindowError } = await (access.supabase as any)
        .from("rematricula_janelas")
        .select("id, ano_letivo, ativa, data_inicio, data_fim, observacao, updated_at")
        .eq("id", parsed.data.id)
        .eq("escola_id", access.escolaId)
        .maybeSingle();
      if (currentWindowError) throw currentWindowError;
      if (!currentWindow) return NextResponse.json({ ok: false, error: "Janela não encontrada" }, { status: 404 });
      existingWindow = currentWindow;
    }
    if (!existingWindow) return NextResponse.json({ ok: false, error: "Janela não encontrada." }, { status: 404 });
    assertWindowDates(parsed.data.data_inicio ?? existingWindow.data_inicio, parsed.data.data_fim ?? existingWindow.data_fim);
    if (parsed.data.ativa === true && new Date(parsed.data.data_fim ?? existingWindow.data_fim).getTime() <= Date.now()) {
      throw new IntakePolicyError("A janela já terminou. Defina uma nova data final antes de a activar.");
    }

    if (parsed.data.balcao_reopen && (!parsed.data.expected_updated_at || parsed.data.ano_letivo !== undefined || parsed.data.ativa !== true || !parsed.data.data_fim)) {
      throw new IntakePolicyError("A reabertura exige a versão consultada, uma nova data final e o mesmo ano.");
    }
    return writeWindow(access,"window_update",parsed.data,parsed.data.expected_updated_at ?? existingWindow.updated_at);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro interno";
    return NextResponse.json({ ok: false, error: message }, { status: err instanceof IntakePolicyError || err instanceof WindowPermissionError ? err.status : 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const access = await requireAccess(req);
    if (!access.ok) return access.response;

    const parsed = DeleteSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos" }, { status: 400 });
    }

    const {data:current,error}=await (access.supabase as any).from("rematricula_janelas")
      .select("updated_at").eq("id",parsed.data.id).eq("escola_id",access.escolaId).maybeSingle();
    if(error)throw error;
    if(!current)return NextResponse.json({ok:false,error:"Janela não encontrada"},{status:404});
    return writeWindow(access,"window_delete",parsed.data,current.updated_at);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro interno";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
