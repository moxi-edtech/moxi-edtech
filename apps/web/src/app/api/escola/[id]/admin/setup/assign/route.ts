import { NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { authenticateSetupRequest, resolveSetupAccess } from "@/lib/api/setupAccess";
import { dispatchAssistNotificacao } from "@/lib/notificacoes/dispatchAssistNotificacao";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Preserve the experience branch HTTP contract; the server owns code mapping,
// pending-state verification, recipients and atomic event persistence.
export async function POST(req: Request, context: RouteContext) {
  const { id: escolaId } = await context.params;
  try {
    const body = await req.json().catch(() => null) as {code?: unknown; ano_letivo_id?: unknown} | null;
    const code = typeof body?.code === "string" ? body.code : "";
    const session = typeof body?.ano_letivo_id === "string" ? body.ano_letivo_id : "";
    if (!/^[A-Z][A-Z_]{2,79}$/.test(code) || !UUID.test(session)) {
      return NextResponse.json({ok:false,error:"Seleccione uma pendência do ano lectivo activo."},{status:400});
    }
    const supabase = await createRouteClient();
    const auth = await authenticateSetupRequest(supabase);
    if (!auth.ok) return auth.response;
    const access = await resolveSetupAccess({supabase,user:auth.user,requestedEscolaId:escolaId,route:"/api/escola/[id]/admin/setup/assign"});
    if (!access.ok) return access.response;
    const result = await dispatchAssistNotificacao({supabase:supabase as never,escolaId:access.escolaId,code,anoLetivoId:session});
    if (!result.ok) {
      const status = result.code==="42501" ? 403 : result.code==="22023" ? 400 :
        result.code==="40001" || result.code==="40P01" ? 409 : 503;
      return NextResponse.json({ok:false,error:status===403?"Sem permissão para passar esta pendência.":status===409?"A pendência mudou. Actualize e tente novamente.":"Não foi possível avisar a equipa."},{status,headers:{"Cache-Control":"private, no-store"}});
    }
    return NextResponse.json({ok:true,notified:result.notified,target:result.target},{headers:{"Cache-Control":"private, no-store"}});
  } catch {
    return NextResponse.json({ok:false,error:"Não foi possível passar esta pendência."},{status:500});
  }
}
