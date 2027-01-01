import "server-only";
import { NextResponse } from "next/server";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_RELATORIOS_FINANCEIROS_ROLE_GROUP } from "@/lib/roles";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const falhaLeitura = (error: string, status = 500) => NextResponse.json({ ok: false, error }, { status });

/**
 * Sessão, papel e escola activa para ler indicadores. As vistas financeiras devolvem zero linhas
 * quando a escola pedida não é a activa: recusar aqui evita mostrar esse vazio como «sem dívida».
 */
export async function acessoLeituraFinanceira(request: Request) {
  const supabase = await supabaseServerTyped<any>();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { response: falhaLeitura("Não autenticado", 401) };
  const params = new URL(request.url).searchParams;
  const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, params.get("escolaId") ?? params.get("escola_id"));
  if (!escolaId) return { response: falhaLeitura("Escola não identificada", 403) };
  const [{ error: roleError }, activa] = await Promise.all([
    requireRoleInSchool({ supabase: supabase as any, escolaId, roles: [...K12_RELATORIOS_FINANCEIROS_ROLE_GROUP] }),
    supabase.rpc("current_tenant_escola_id"),
  ]);
  if (roleError) return { response: roleError };
  if (activa.error || activa.data !== escolaId) return { response: falhaLeitura("Abra o portal desta escola para consultar os valores.", 409) };
  return { supabase, escolaId, params };
}
