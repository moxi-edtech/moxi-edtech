import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

// The old HTTP route accepted browser-supplied provider evidence. Gateway
// confirmation is now exclusively performed by verified provider workers.
export async function POST() {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  return NextResponse.json({ ok: false, code: "GATEWAY_CONFIRMATION_REQUIRED", error: "Consulte o estado no provedor ou valide o comprovativo nos Recebimentos." }, { status: 409 });
}
