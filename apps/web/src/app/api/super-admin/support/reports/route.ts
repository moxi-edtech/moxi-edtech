import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
export const dynamic = "force-dynamic";
const reply = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function GET() {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  const db = createServiceRoleClient() as unknown as SupabaseClient;
  const result = await db.from("support_reports").select("id,escola_id,reporter_id,operation,correlation_id,http_status,note,created_at").order("created_at", { ascending: false }).limit(50);
  return result.error ? reply({ ok: false }, 503) : reply({ ok: true, items: result.data ?? [] });
}
