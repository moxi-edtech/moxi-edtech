import { NextResponse } from "next/server";
import { createSchoolRoleGuard } from "@/lib/authz";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { ACADEMIC_ACTION_ROLES, isActionCount } from "@/lib/portal-actions/academic";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  const school = query.get("school");
  const actor = query.get("actor");
  if (!school || !actor) return NextResponse.json({ ok: false }, { status: 400 });
  const supabase = await supabaseServerTyped<any>();
  const guard = await createSchoolRoleGuard(supabase);
  if (!guard.user) return NextResponse.json({ ok: false }, { status: 401 });
  if (guard.user.id !== actor) return NextResponse.json({ ok: false }, { status: 403 });
  const escolaId = await resolveEscolaIdForUser(supabase, guard.user.id, school);
  if (!escolaId) return NextResponse.json({ ok: false }, { status: 403 });
  const authz = await guard.requireRoleInSchool({ escolaId, roles: [...ACADEMIC_ACTION_ROLES] });
  if (authz.error) return authz.error;

  const [reabertura, planos] = await Promise.allSettled([
    supabase.from("excecoes_pauta").select("id", { count: "exact", head: true })
      .eq("escola_id", escolaId).eq("status", "PENDENTE").abortSignal(req.signal),
    supabase.from("planos_aula").select("id", { count: "exact", head: true })
      .eq("escola_id", escolaId).eq("status", "enviado").abortSignal(req.signal),
  ]);
  const count = (result: typeof reabertura) =>
    result.status === "fulfilled" && !result.value.error && isActionCount(result.value.count)
      ? result.value.count : null;
  const reaberturaCount = count(reabertura);
  const planosCount = count(planos);
  if (reaberturaCount === null && planosCount === null) {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  return NextResponse.json({ ok: true, escolaId, userId: guard.user.id, reabertura: reaberturaCount, planos: planosCount },
    { headers: { "Cache-Control": "private, no-store" } });
}
