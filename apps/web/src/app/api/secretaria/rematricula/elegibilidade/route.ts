import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoleInSchool } from "@/lib/authz";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveRematriculaEligibility } from "@/lib/rematricula/resolve-eligibility-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// Normal portal eligibility, not authorization for exceptional Balcao operations.
// No service role; all reads execute in the authenticated staff scope.
export async function GET(request: Request) {
  try {
    const parsed = z.string().uuid().safeParse(new URL(request.url).searchParams.get("aluno_id"));
    if (!parsed.success) return NextResponse.json({ ok: false, error: "Aluno inválido" }, { status: 400 });
    const alunoId = parsed.data;
    const supabase = await supabaseServerTyped<any>();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    const escolaId = await resolveEscolaIdForUser(supabase, user.id);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não identificada" }, { status: 403 });
    const authz = await requireRoleInSchool({
      supabase, escolaId,
      roles: ["secretaria", "admin_secretaria", "admin_secretario", "admin", "admin_escola", "staff_admin", "diretor"],
    });
    if (authz.error) return authz.error;
    const { data: aluno, error } = await supabase.from("alunos").select("id")
      .eq("escola_id", escolaId).eq("id", alunoId).is("deleted_at", null).maybeSingle();
    if (error) throw error;
    if (!aluno) return NextResponse.json({ ok: false, error: "Aluno não encontrado" }, { status: 404 });
    const result = await resolveRematriculaEligibility(supabase, escolaId, alunoId);
    // Do not export bank information, financial instruments or grade details.
    return NextResponse.json({
      ok: true, eligible: result.eligible === true, code: "code" in result ? result.code : null,
      nextAno: "nextAno" in result ? result.nextAno : null,
      alreadyDone: "alreadyDone" in result && result.alreadyDone === true,
      reason: result.reason,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível verificar a elegibilidade" }, { status: 500 });
  }
}
