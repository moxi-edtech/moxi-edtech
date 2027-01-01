import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { destinoFinanceiroAntigo } from "@/lib/financeiro/ecras-modais";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";

/** Endereços antigos sem escola: seguem para o portal da escola sem montar outra moldura pelo caminho. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ caminho?: string[] }> }) {
  const { caminho = [] } = await params;
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const metaEscolaId = (user?.app_metadata as { escola_id?: string | null } | undefined)?.escola_id ?? null;
  const escolaId = user ? await resolveEscolaIdForUser(supabase, user.id, null, metaEscolaId ? String(metaEscolaId) : null) : null;
  redirect(escolaId ? destinoFinanceiroAntigo(escolaId, caminho, request.nextUrl.searchParams) : "/");
}
