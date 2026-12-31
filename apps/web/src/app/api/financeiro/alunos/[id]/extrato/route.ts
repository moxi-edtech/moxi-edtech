import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoleInSchool } from "@/lib/authz";
import { lerExtratoPropinas } from "@/lib/financeiro/extrato-propinas";
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";

const responder = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const alunoId = z.string().uuid().safeParse((await params).id);
  if (!alunoId.success) return responder({ ok: false, error: "Aluno inválido" }, 400);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return responder({ ok: false, error: "Não autenticado" }, 401);

  const escolaId = await resolveEscolaIdForUser(supabase, user.id, new URL(request.url).searchParams.get("escola_id"));
  if (!escolaId) return responder({ ok: false, error: "Escola não identificada" }, 403);

  const { error: roleError } = await requireRoleInSchool({ supabase, escolaId, roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP] });
  if (roleError) return roleError;

  const extrato = await lerExtratoPropinas(supabase, escolaId, alunoId.data);
  if (!extrato) return responder({ ok: false, error: "Não foi possível carregar o extracto." }, 500);
  if (extrato === "inexistente") return responder({ ok: false, error: "Aluno não encontrado nesta escola." }, 404);
  return responder({ ok: true, extrato });
}
