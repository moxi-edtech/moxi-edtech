import { withSupportIncident, authorizeSupportIncident } from "@/lib/support/incident-server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { requireRoleInSchool } from "@/lib/authz";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { K12_SECRETARIA_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  motivo: z.string().max(500).optional(),
  is_override_manual: z.boolean().default(false),
  status_override: z
    .enum(["TRANSFERIDO", "ANULADO"])
    .optional(),
});

const ALLOWED_ROLES = K12_SECRETARIA_OPERACIONAL_ROLE_GROUP;
const OVERRIDE_ROLES = ["admin", "admin_escola", "staff_admin", "admin_financeiro"] as const;

async function handlePOST(
  request: Request,
  { params }: { params: Promise<{ matriculaId: string }> }
) {
  try {
    const parsed = BodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues?.[0]?.message || "Payload inválido" },
        { status: 400 }
      );
    }

    const supabase = await supabaseServerTyped<any>();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    const { matriculaId } = await params;
    if (!z.string().uuid().safeParse(matriculaId).success) {
      return NextResponse.json({ ok: false, error: "Matrícula inválida." }, { status: 400 });
    }
    const { data: matriculaData, error: matriculaError } = await supabase
      .from("matriculas")
      .select("escola_id")
      .eq("id", matriculaId)
      .single();

    if (matriculaError || !matriculaData?.escola_id) {
      return NextResponse.json({ ok: false, error: "Matrícula não encontrada." }, { status: 404 });
    }

    const escolaId = matriculaData.escola_id as string;
    const resolvedEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, escolaId);
    if (!resolvedEscolaId || resolvedEscolaId !== escolaId) {
      return NextResponse.json({ ok: false, error: "Escola inválida" }, { status: 403 });
    }

    const { error: authError } = await requireRoleInSchool({
      supabase,
      escolaId,
      roles: [...ALLOWED_ROLES],
    });
    if (authError) return authError;
    authorizeSupportIncident(escolaId, user.id);

    const isOverride = parsed.data.is_override_manual;
    const overrideStatus = parsed.data.status_override;

    if (isOverride && !overrideStatus) {
      return NextResponse.json(
        { ok: false, error: "status_override é obrigatório quando is_override_manual=true" },
        { status: 400 }
      );
    }

    if (isOverride) {
      const { error: overrideAuthError } = await requireRoleInSchool({
        supabase,
        escolaId,
        roles: [...OVERRIDE_ROLES],
      });
      if (overrideAuthError) {
        return NextResponse.json(
          { ok: false, error: "Apenas Admin/Direção pode aplicar override manual" },
          { status: 403 }
        );
      }
    }

    const { data: result, error: rpcError } = await supabase.rpc("finalizar_matricula_blindada", {
      p_escola_id: escolaId,
      p_matricula_id: matriculaId,
      p_motivo: parsed.data.motivo ?? null,
      p_is_override_manual: isOverride,
      p_status_override: isOverride ? overrideStatus?.toLowerCase() ?? null : null,
    });

    if (rpcError) {
      if (rpcError.message.includes("Não é possível finalizar")) {
        return NextResponse.json({ ok: false, error: rpcError.message }, { status: 422 });
      }
      if (rpcError.message.includes("Conflito de concorrência")) {
        return NextResponse.json({ ok: false, error: rpcError.message }, { status: 409 });
      }
      return NextResponse.json({ ok: false, error: rpcError.message }, { status: 400 });
    }

    if (result?.ok !== true) {
      return NextResponse.json({
        ok: false,
        error: result?.message || "A decisão académica não permite a finalização.",
        motivos: Array.isArray(result?.motivos) ? result.motivos : [],
        code: result?.status === "incompleto" ? "ACADEMIC_GRADES_INCOMPLETE" : "ENROLLMENT_CLOSE_BLOCKED",
      }, { status: result?.status === "incompleto" ? 422 : 409 });
    }

    return NextResponse.json({ ok: true, status: result.status, origem: result.status_fecho_origem,
      message: "Finalização académica registada.", });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export const POST = withSupportIncident("enrollment.finalize", handlePOST);
