import { readPasswordRotationStatus, passwordRotationBlocked } from "@moxi/auth-middleware";
import { NextResponse } from "next/server";
import { supabaseRouteClient } from "@/lib/supabaseServer";

const areas = ["admin", "comercial", "implementacao", "suporte", "financeiro", "tecnologia"] as const;
type Area = typeof areas[number];
export async function requireCrmRoute() {
  const supabase = await supabaseRouteClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  const deny = (status: number, message: string) => ({ ok: false as const, response: NextResponse.json({error:message}, {status, headers:{"Cache-Control":"no-store"}}) });
  if (error || !user) return deny(401,"Inicie sessão para continuar.");
  try {
    if (passwordRotationBlocked(await readPasswordRotationStatus(supabase))) return deny(403,"Altere a sua palavra-passe ou volte a iniciar sessão.");
  } catch { return deny(503,"Não foi possível confirmar o acesso. Tente novamente."); }
  const {data, error: accessError} = await (supabase as any).rpc("crm_internal_access");
  if (accessError) return deny(503,"Não foi possível confirmar o acesso. Tente novamente.");
  if (!areas.includes(data)) return deny(403,"Não tem acesso à equipa.");
  return {ok:true as const, supabase, user, area:data as Area};
}
