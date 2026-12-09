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

async function assertCoupledFutureIntake(access: { supabase: any; escolaId: string }, anoLetivo: number) {
  const [{ data: activeYear, error: activeYearError }, { data: school, error: schoolError }] = await Promise.all([
    access.supabase
      .from("anos_letivos")
      .select("ano, data_inicio")
      .eq("escola_id", access.escolaId)
      .eq("ativo", true)
      .maybeSingle(),
    access.supabase
      .from("escolas")
      .select("config_portal_admissao")
      .eq("id", access.escolaId)
      .maybeSingle(),
  ]);

  if (activeYearError) throw activeYearError;
  if (schoolError) throw schoolError;
  const activeYearStartsAt = activeYear?.data_inicio
    ? new Date(`${activeYear.data_inicio}T00:00:00`)
    : null;
  const activeYearNotStarted = Boolean(
    activeYearStartsAt && Number.isFinite(activeYearStartsAt.getTime()) && activeYearStartsAt > new Date(),
  );

  if (
    activeYear?.ano !== undefined &&
    anoLetivo <= Number(activeYear.ano) &&
    !(anoLetivo === Number(activeYear.ano) && activeYearNotStarted)
  ) {
    throw new IntakePolicyError("A rematrícula só pode ser aberta para um ano posterior ao ano letivo ativo.");
  }

  // Durante a preparação pré-início, alunos já matriculados no ano anterior
  // podem rematricular-se para o ano ativo sem depender da candidatura formal
  // de novos alunos. Esses fluxos são independentes para a escola.
  if (anoLetivo === Number(activeYear?.ano) && activeYearNotStarted) {
    return;
  }

  const config = school?.config_portal_admissao;
  const formalYear = config && typeof config === "object" && !Array.isArray(config)
    ? Number((config as Record<string, unknown>).ano_letivo_formais_aberto)
    : NaN;
  if (!Number.isInteger(formalYear) || formalYear !== anoLetivo) {
    throw new IntakePolicyError("Abra primeiro as candidaturas formais do mesmo ano; candidaturas e rematrículas usam uma única janela.");
  }
}

/**
 * Exceção controlada para recuperar a janela do ano ATIVO no próprio balcão.
 * A abertura nunca ignora os requisitos RAA, financeiros ou a sessão MED.
 */
async function requireBalcaoWindowRecovery(
  access: { supabase: any; escolaId: string },
  anoLetivoId: string | undefined,
  anoLetivo: number,
  observacao: string | null | undefined,
  dataInicio: string | undefined,
  dataFim: string | undefined,
) {
  if (!anoLetivoId || !observacao?.trim() || observacao.trim().length < 10) {
    throw new IntakePolicyError("Informe a sessão selecionada e uma justificação com pelo menos 10 caracteres.");
  }
  if (!dataInicio || !dataFim) throw new IntakePolicyError("Indique as datas de abertura e encerramento.");
  assertWindowDates(dataInicio, dataFim);
  const now = Date.now();
  if (new Date(dataInicio).getTime() > now || new Date(dataFim).getTime() <= now) {
    throw new IntakePolicyError("A abertura deve começar agora ou antes e terminar numa data futura.");
  }
  const authz = await requireRoleInSchool({
    supabase: access.supabase,
    escolaId: access.escolaId,
    roles: ["admin", "admin_escola", "staff_admin", "admin_secretaria", "diretor"],
  });
  if (authz.error) throw new WindowPermissionError("Só a direção ou um administrador autorizado pode reabrir a janela.");
  const { data: ano, error } = await access.supabase
    .from("anos_letivos")
    .select("id, ano, ativo, data_inicio, data_fim")
    .eq("id", anoLetivoId)
    .eq("escola_id", access.escolaId)
    .eq("ano", anoLetivo)
    .eq("ativo", true)
    .maybeSingle();
  if (error) throw error;
  if (!ano) throw new IntakePolicyError("O ano selecionado não é a sessão ativa desta escola.");
  if (ano.data_fim && new Date(dataFim).getTime() > new Date(`${ano.data_fim}T23:59:59+01:00`).getTime()) {
    throw new IntakePolicyError("O encerramento da janela não pode ultrapassar o final da sessão letiva selecionada.");
  }
}

// Best-effort independent journal; the canonical updated_by and observation
// remain recorded on the window even if this secondary write fails.
async function journalBalcaoRecovery(
  access: { supabase: any; escolaId: string; userId: string },
  item: unknown,
  before: unknown,
  reason: string,
): Promise<boolean> {
  const { error } = await access.supabase.from("escola_auditoria").insert({
    escola_id: access.escolaId,
    acao: "rematricula_janela_reaberta_balcao",
    mensagem: "Janela de rematrícula alterada dentro do Balcão.",
    dados: { actor_id: access.userId, motivo: reason, antes: before, depois: item },
  });
  if (error) {
    console.error("[rematricula/janelas] audit journal failed", error);
    return false;
  }
  return true;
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

    const { data: anoRow, error: anoError } = await access.supabase
      .from("anos_letivos")
      .select("ano")
      .eq("escola_id", access.escolaId)
      .eq("ano", parsed.data.ano_letivo)
      .maybeSingle();

    if (anoError) throw anoError;
    if (!anoRow) {
      return NextResponse.json({ ok: false, error: "Ano letivo não existe para esta escola" }, { status: 400 });
    }

    if (parsed.data.balcao_reopen) {
      if (!parsed.data.ativa) throw new IntakePolicyError("A recuperação deve deixar a janela aberta.");
      await requireBalcaoWindowRecovery(
        access, parsed.data.ano_letivo_id, parsed.data.ano_letivo,
        parsed.data.observacao, parsed.data.data_inicio, parsed.data.data_fim,
      );
    } else if (parsed.data.ativa) {
      await assertCoupledFutureIntake({ supabase: access.supabase as any, escolaId: access.escolaId }, parsed.data.ano_letivo);
    }

    const { data, error } = await (access.supabase as any)
      .from("rematricula_janelas")
      .insert({
        escola_id: access.escolaId,
        ano_letivo: parsed.data.ano_letivo,
        data_inicio: parsed.data.data_inicio,
        data_fim: parsed.data.data_fim,
        ativa: parsed.data.ativa,
        observacao: parsed.data.observacao || null,
        created_by: access.userId,
        updated_by: access.userId,
      })
      .select("id, escola_id, ano_letivo, data_inicio, data_fim, ativa, observacao, created_at, updated_at")
      .single();

    if (error) {
      const message = error.code === "23505"
        ? "Já existe uma janela ativa para este ano letivo. Desative ou edite a janela atual."
        : error.message;
      return NextResponse.json({ ok: false, error: message }, { status: error.code === "23505" ? 409 : 500 });
    }

    const auditOk = !parsed.data.balcao_reopen || await journalBalcaoRecovery(
      access, data, null, parsed.data.observacao ?? "",
    );
    return NextResponse.json({ ok: true, item: data, audit_warning: !auditOk });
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

    if (parsed.data.ano_letivo !== undefined) {
      const { data: anoRow, error: anoError } = await access.supabase
        .from("anos_letivos")
        .select("ano")
        .eq("escola_id", access.escolaId)
        .eq("ano", parsed.data.ano_letivo)
        .maybeSingle();

      if (anoError) throw anoError;
      if (!anoRow) {
        return NextResponse.json({ ok: false, error: "Ano letivo não existe para esta escola" }, { status: 400 });
      }
    }

    const effectiveYear = parsed.data.ano_letivo ?? existingWindow?.ano_letivo;
    const effectiveActive = parsed.data.ativa ?? existingWindow?.ativa;
    if (parsed.data.balcao_reopen) {
      if (!existingWindow || parsed.data.ano_letivo !== undefined || !parsed.data.expected_updated_at || parsed.data.ativa !== true) {
        throw new IntakePolicyError("A reabertura exige a versão consultada da janela, sem alterar o ano.");
      }
      if (!parsed.data.data_fim) throw new IntakePolicyError("Escolha uma data final futura.");
      await requireBalcaoWindowRecovery(
        access, parsed.data.ano_letivo_id, existingWindow.ano_letivo,
        parsed.data.observacao,
        parsed.data.data_inicio ?? existingWindow.data_inicio,
        parsed.data.data_fim,
      );
    } else if (effectiveYear !== undefined && effectiveActive) {
      await assertCoupledFutureIntake({ supabase: access.supabase as any, escolaId: access.escolaId }, effectiveYear);
    }

    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
      updated_by: access.userId,
    };
    for (const key of ["ano_letivo", "data_inicio", "data_fim", "ativa", "observacao"] as const) {
      if (parsed.data[key] !== undefined) patch[key] = parsed.data[key] === "" ? null : parsed.data[key];
    }

    let update = (access.supabase as any)
      .from("rematricula_janelas")
      .update(patch)
      .eq("id", parsed.data.id)
      .eq("escola_id", access.escolaId);
    // Use the version supplied by the editor or the version read in this request.
    if (parsed.data.expected_updated_at) {
      update = update.eq("updated_at", parsed.data.expected_updated_at);
    } else {
      update = update.eq("updated_at", existingWindow.updated_at);
    }
    const { data, error } = await update
      .select("id, escola_id, ano_letivo, data_inicio, data_fim, ativa, observacao, created_at, updated_at")
      .maybeSingle();

    if (error) {
      const message = error.code === "23505"
        ? "Já existe uma janela ativa para este ano letivo. Desative ou edite a janela atual."
        : error.message;
      return NextResponse.json({ ok: false, error: message }, { status: error.code === "23505" ? 409 : 500 });
    }
    if (!data) return NextResponse.json({ ok: false, error: "A janela foi alterada por outra pessoa. Actualize antes de guardar." }, { status: 409 });

    const auditOk = !parsed.data.balcao_reopen || await journalBalcaoRecovery(
      access, data, existingWindow, parsed.data.observacao ?? "",
    );
    return NextResponse.json({ ok: true, item: data, audit_warning: !auditOk });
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

    const { error, count } = await (access.supabase as any)
      .from("rematricula_janelas")
      .delete({ count: "exact" })
      .eq("id", parsed.data.id)
      .eq("escola_id", access.escolaId);

    if (error) throw error;
    if (!count) return NextResponse.json({ ok: false, error: "Janela não encontrada" }, { status: 404 });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro interno";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
