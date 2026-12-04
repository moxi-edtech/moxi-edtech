import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
const reply = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const roles = ["admin", "admin_escola", "staff_admin", "diretor", "secretaria", "secretaria_financeiro", "admin_financeiro", "financeiro", "admin_secretaria", "admin_secretario", "professor"];
export async function authorizeSupportSchool(requested?: string) {
  const db = await supabaseServer();
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return { ok: false as const, response: reply({ok:false},401) };
  const school = await resolveEscolaIdForUser(db, user.id, requested);
  if (!school) return { ok: false as const, response: reply({ok:false},403) };
  const membership = await db.from("escola_users").select("papel").eq("escola_id",school).eq("user_id",user.id).in("papel",roles).limit(1);
  if(membership.error || !membership.data?.length) return {ok:false as const,response:reply({ok:false},403)};
  return {ok:true as const, db:db as unknown as SupabaseClient, school, user};
}
