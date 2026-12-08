import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { AcademicYearContextError, resolveAcademicYearContext } from "@/lib/academic-year/context";
import { validateOfficialCalendarAdjustment } from "@/lib/academico/official-calendar-write-guard";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const periodSchema = z.object({
  id: z.string().uuid().optional(),
  ano_letivo_id: z.string().uuid(),
  tipo: z.enum(["TRIMESTRE", "SEMESTRE", "BIMESTRE"]),
  numero: z.number().int().min(1).max(4),
  data_inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  data_fim: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  trava_notas_em: z.string().datetime().optional().nullable(),
  peso: z.number().int().min(0).max(100).optional().nullable(),
});

const bodySchema = z.object({
  ano_letivo_id: z.string().uuid(),
  data_inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  data_fim: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodos: z.array(periodSchema).max(20),
  motivo: z.string().trim().min(5).max(1000).optional(),
});

function isValidDateRange(start: string, end: string) {
  return start <= end;
}

function hasOverlap(periodos: Array<{ data_inicio: string; data_fim: string }>) {
  const sorted = [...periodos].sort((a, b) => a.data_inicio.localeCompare(b.data_inicio));
  return sorted.some((periodo, index) => index > 0 && periodo.data_inicio <= sorted[index - 1].data_fim);
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>();
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const { id: requestedEscolaId } = await params;
    const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id, requestedEscolaId);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Sem permissão para esta escola." }, { status: 403 });
    const authz = await requireRoleInSchool({
      supabase,
      escolaId,
      roles: ["admin", "admin_escola", "staff_admin", "admin_secretaria", "admin_financeiro", "diretor", "secretaria"],
    });
    if (authz.error) return authz.error;

    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." }, { status: 400 });
    const body = parsed.data;

    if (!isValidDateRange(body.data_inicio, body.data_fim)) {
      return NextResponse.json({ ok: false, error: "A data de início do ano letivo deve ser anterior à data de fim." }, { status: 400 });
    }
    if (body.periodos.some((periodo) => periodo.ano_letivo_id !== body.ano_letivo_id)) {
      return NextResponse.json({ ok: false, error: "Todos os períodos devem pertencer ao ano letivo selecionado." }, { status: 400 });
    }
    if (body.periodos.some((periodo) => !isValidDateRange(periodo.data_inicio, periodo.data_fim))) {
      return NextResponse.json({ ok: false, error: "Existe um período com datas inválidas." }, { status: 400 });
    }
    if (hasOverlap(body.periodos)) {
      return NextResponse.json({ ok: false, error: "Os períodos letivos não podem sobrepor-se." }, { status: 400 });
    }
    if (body.periodos.some((periodo) => periodo.data_inicio < body.data_inicio || periodo.data_fim > body.data_fim)) {
      return NextResponse.json({ ok: false, error: "Os períodos devem estar dentro do intervalo do ano letivo." }, { status: 400 });
    }

    const context = await resolveAcademicYearContext(supabase, {
      userId: auth.user.id,
      requestedEscolaId: escolaId,
      requestedAcademicYearId: body.ano_letivo_id,
      operation: "READ",
    });
    if (context.status !== "ACTIVE") {
      return NextResponse.json({ ok: false, error: "Só é possível alterar prazos do ano lectivo activo.", code: "ACADEMIC_YEAR_CLOSED" }, { status: 409 });
    }

    let periodsForWrite: Array<Record<string, unknown>> = body.periodos;
    const yearNumber = Number(context.anoLetivoLabel.split("/")[0]);
    if (yearNumber >= 2026) {
      const [{ data: currentYear, error: yearReadError }, { data: configured, error: periodReadError }] = await Promise.all([
        supabase.from("anos_letivos").select("data_inicio,data_fim")
          .eq("id", body.ano_letivo_id).eq("escola_id", escolaId).maybeSingle(),
        supabase.from("periodos_letivos")
          .select("id,numero,tipo,data_inicio,data_fim,peso,trava_notas_em,source_template_id,source_item_id,source_version,offering_id")
          .eq("ano_letivo_id", body.ano_letivo_id).eq("escola_id", escolaId)
          .eq("tipo", "TRIMESTRE"),
      ]);
      if (yearReadError || periodReadError) throw yearReadError ?? periodReadError;
      const existing = configured ?? [];
      const sourceIds = [...new Set(existing.map((periodo) => periodo.source_template_id).filter(Boolean))];
      let officialTemplate: any = null;
      if (sourceIds.length === 1) {
        const { data, error } = await supabase.from("calendario_templates")
          .select("id,ano_base,data_inicio,data_fim,is_oficial,estado,versao_documento,items:calendario_template_items(id,numero,tipo,data_inicio,data_fim,peso)")
          .eq("id", sourceIds[0]).maybeSingle();
        if (error) throw error;
        officialTemplate = data;
      }

      const validated = validateOfficialCalendarAdjustment({
        academicYear: yearNumber, academicYearId: body.ano_letivo_id,
        requestedYearStart: body.data_inicio, requestedYearEnd: body.data_fim,
        currentYearStart: currentYear?.data_inicio ?? "",
        currentYearEnd: currentYear?.data_fim ?? "",
        existing, requested: body.periodos, template: officialTemplate,
        motivo: body.motivo,
      });
      if (!validated.ok) {
        const missingReason = validated.code === "CALENDAR_LOCK_CHANGE_REASON_REQUIRED";
        return NextResponse.json({
          ok: false, code: validated.code,
          error: missingReason
            ? "Indique o motivo antes de alterar os prazos das notas."
            : "O ano e os períodos devem coincidir com o calendário oficial publicado. Solicite conciliação.",
        }, { status: missingReason ? 400 : 409 });
      }
      if (validated.lockChanged) {
        const director = await requireRoleInSchool({
          supabase, escolaId,
          roles: ["admin", "admin_escola", "diretor"],
        });
        if (director.error) return director.error;
      }
      const editedNumbers = new Set(body.periodos.filter(p=>p.trava_notas_em !== undefined).map(p=>p.numero));
      periodsForWrite = validated.periods.filter(p=>editedNumbers.has(p.numero));
    }

    // School settings never write the academic-year identity or official dates.
    const { data: year, error: yearError } = await supabase
      .from("anos_letivos")
      .select("id, data_inicio, data_fim, ativo")
      .eq("id", body.ano_letivo_id)
      .eq("escola_id", escolaId)
      .maybeSingle();
    if (yearError) throw yearError;
    if (!year) return NextResponse.json({ ok: false, error: "Ano letivo não encontrado nesta escola." }, { status: 404 });

    if (!year.ativo || year.data_inicio !== body.data_inicio || year.data_fim !== body.data_fim) {
      return NextResponse.json({ ok: false, code: "ACADEMIC_YEAR_CONTROLLED_WRITE_REQUIRED", error: "As datas do ano lectivo são definidas pelo KLASSE." }, { status: 409 });
    }
    if (yearNumber < 2026) {
      const { data: existing, error: readError } = await supabase.from("periodos_letivos")
        .select("id,numero,tipo,data_inicio,data_fim,peso,trava_notas_em")
        .eq("escola_id", escolaId).eq("ano_letivo_id", year.id);
      if (readError) throw readError;
      if (!existing || existing.length !== body.periodos.length ||
          new Set(body.periodos.map(p => p.id)).size !== existing.length ||
          body.periodos.some(p => !existing.some(e => e.id === p.id && e.numero === p.numero &&
            e.tipo === p.tipo && e.data_inicio === p.data_inicio && e.data_fim === p.data_fim &&
            (e.peso ?? null) === (p.peso ?? null)))) {
        return NextResponse.json({ ok: false, code: "ACADEMIC_YEAR_CONTROLLED_WRITE_REQUIRED", error: "As datas e pesos dos períodos não podem ser alterados." }, { status: 409 });
      }
      const director = await requireRoleInSchool({ supabase, escolaId, roles: ["admin", "admin_escola", "diretor"] });
      if (director.error) return director.error;
    }

    const { error: periodsError } = await supabase.rpc("upsert_bulk_periodos_letivos", {
      p_escola_id: escolaId,
      p_periodos_data: periodsForWrite,
    });
    if (periodsError) throw periodsError;

    const { error: auditError } = await supabase.from("audit_logs").insert({
      escola_id: escolaId,
      actor_id: auth.user.id,
      action: "CALENDARIO_EXCECAO_MANUAL_ATUALIZADA",
      entity: "anos_letivos",
      entity_id: body.ano_letivo_id,
      portal: "admin",
      details: {
        motivo: body.motivo ?? "Ajuste manual do calendário escolar",
        fonte_normativa: "calendario_oficial_med",
        quantidade_periodos: body.periodos.length,
        data_inicio: body.data_inicio,
        data_fim: body.data_fim,
      },
    });
    if (auditError) throw auditError;

    return NextResponse.json({ ok: true, context, year, periods: body.periodos });
  } catch (cause) {
    if (cause instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: cause.message, code: cause.code }, { status: cause.status });
    }
    return NextResponse.json({ ok: false, error: cause instanceof Error ? cause.message : "Não foi possível guardar o calendário." }, { status: 500 });
  }
}
