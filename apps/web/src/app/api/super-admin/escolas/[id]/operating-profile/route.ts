import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { invalidateSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import { FINANCE_MODELS, SCHOOL_SECTORS, isValidSchoolFinanceCombination } from "@/lib/school-profile/types";

export const dynamic = "force-dynamic";

const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const schema = z.object({
  profileId: z.string().uuid().nullable(),
  schoolSector: z.enum(SCHOOL_SECTORS),
  financeModel: z.enum(FINANCE_MODELS),
  emolumentsAuthorized: z.boolean(),
  reason: z.string().trim().min(3).max(500),
}).strict().refine((value) => isValidSchoolFinanceCombination(value.schoolSector, value.financeModel));
type Ctx = { params: Promise<{ id: string }> };
type Row = {
  id: string; school_sector: string; finance_model: string; effective_from: string; emoluments_authorized?: boolean;
  regulatory_profile: string; assessment_policy: string; document_profile: string;
};

const STALE = "O perfil foi alterado entretanto. Reveja e volte a guardar.";
const missingFunction = (code?: string) => code === "PGRST202" || code === "42883";
const publicProfile = (row: Row) => ({
  id: row.id,
  schoolSector: row.school_sector,
  financeModel: row.finance_model,
  emolumentsAuthorized: row.emoluments_authorized ?? false,
  since: row.effective_from,
});

function failure(error: { code?: string; message?: string }) {
  const message = error.message ?? "";
  if (error.code === "42501" || message.includes("permission denied")) return reply({ ok: false, error: "Sem autorização." }, 403);
  if (error.code === "40001") return reply({ ok: false, code: "PROFILE_STALE", error: STALE }, 409);
  if (error.code === "P0002") return reply({ ok: false, error: "Escola não encontrada." }, 404);
  if (message.includes("PROFILE_PENDING_PAYMENTS")) {
    return reply({ ok: false, code: "PROFILE_PENDING_PAYMENTS", error: "Há pagamentos por confirmar nesta escola. Conclua-os antes de mudar a cobrança." }, 409);
  }
  console.error("[operating-profile]", error.code);
  return reply({ ok: false, error: "Não foi possível guardar o perfil. Tente novamente." }, 503);
}

const readActive = (supabase: any, schoolId: string) => supabase
  .from("school_operating_profiles").select("*").eq("school_id", schoolId).eq("status", "active")
  .order("effective_from", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();

export async function GET(_: Request, { params }: Ctx) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return reply({ ok: false, error: "Escola inválida." }, 400);
  const supabase = auth.supabase as any;
  const [{ data, error }, enforced] = await Promise.all([
    readActive(supabase, id.data),
    supabase.rpc("school_profile_enforced_v1"),
  ]);
  if (error || (enforced.error && !missingFunction(enforced.error.code))) {
    return reply({ ok: false, error: "Não foi possível carregar o perfil." }, 503);
  }
  return reply({ ok: true, profile: data ? publicProfile(data) : null, canAuthorizeEmoluments: !enforced.error });
}

export async function PUT(request: Request, { params }: Ctx) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  const id = z.string().uuid().safeParse((await params).id);
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!id.success || !body.success) return reply({ ok: false, error: "Escolha o tipo de escola, a cobrança e indique o motivo." }, 400);
  const supabase = auth.supabase as any;
  const input = body.data;

  const { data, error } = await supabase.rpc("set_school_operating_profile_v2", {
    p_school_id: id.data,
    p_expected_profile_id: input.profileId,
    p_school_sector: input.schoolSector,
    p_finance_model: input.financeModel,
    p_emoluments_authorized: input.emolumentsAuthorized,
    p_reason: input.reason,
  });
  if (!error) {
    invalidateSchoolOperatingProfile(id.data);
    return reply({ ok: true, profile: publicProfile(data) });
  }
  if (!missingFunction(error.code)) return failure(error);

  // Before the new database rules are installed the existing audited writer remains the only one.
  // It cannot record the one-off authorisation, so that choice is refused instead of lost.
  if (input.financeModel === "budget" && input.emolumentsAuthorized) {
    return reply({ ok: false, error: "A cobrança de serviços nesta escola ainda não está disponível." }, 503);
  }
  const current = await readActive(supabase, id.data);
  if (current.error) return failure(current.error);
  if ((current.data?.id ?? null) !== input.profileId) return failure({ code: "40001" });
  const legacy = await supabase.rpc("set_school_operating_profile", {
    p_school_id: id.data,
    p_school_sector: input.schoolSector,
    p_regulatory_profile: current.data?.regulatory_profile ?? "unspecified",
    p_finance_model: input.financeModel,
    p_assessment_policy: current.data?.assessment_policy ?? "custom",
    p_document_profile: current.data?.document_profile ?? "unspecified",
    p_effective_from: new Date().toISOString().slice(0, 10),
    p_reason: input.reason,
    p_confirm: true,
  });
  if (legacy.error) return failure(legacy.error);
  invalidateSchoolOperatingProfile(id.data);
  const saved = await readActive(supabase, id.data);
  if (saved.error || !saved.data) return failure(saved.error ?? {});
  return reply({ ok: true, profile: publicProfile(saved.data) });
}
