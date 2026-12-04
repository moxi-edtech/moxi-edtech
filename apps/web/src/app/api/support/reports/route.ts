import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { reportSchema } from "@/lib/support/report-contract";

export const dynamic = "force-dynamic";
const reply = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const roles = ["admin", "admin_escola", "staff_admin", "diretor", "secretaria", "secretaria_financeiro", "admin_financeiro", "financeiro", "admin_secretaria", "admin_secretario", "professor"];

export async function POST(request: Request) {
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site") return reply({ ok: false }, 403);
    if (!request.headers.get("content-type")?.startsWith("application/json")) return reply({ ok: false }, 415);
    const raw = await request.text();
    if (raw.length > 8192) return reply({ ok: false }, 413);
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return reply({ ok: false }, 400); }
    const parsed = reportSchema.safeParse(body);
    if (!parsed.success) return reply({ ok: false }, 400);
    const db = await supabaseServer();
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user) return reply({ ok: false }, 401);
    const input = parsed.data;
    const school = await resolveEscolaIdForUser(db, user.id, input.schoolParam);
    if (!school) return reply({ ok: false }, 403);
    // The resolver caches; verify actual membership again, and RLS checks on write.
    const membership = await db.from("escola_users").select("papel").eq("escola_id", school).eq("user_id", user.id).in("papel", roles).limit(1);
    if (membership.error || !membership.data?.length) return reply({ ok: false }, 403);
    // Temporary untyped boundary until the incremental migration regenerates Database.
    const reports = (db as unknown as SupabaseClient).from("support_reports");
    const result = await reports.upsert({
      id: input.reportId, escola_id: school, reporter_id: user.id,
      operation: input.operation, correlation_id: input.correlationId ?? null,
      http_status: input.status ?? null, note: input.note || null,
    }, { onConflict: "escola_id,reporter_id,id", ignoreDuplicates: true });
    if (result.error) return reply({ ok: false }, result.error.code === "P0001" && result.error.message === "SUPPORT_RATE_LIMIT" ? 429 : 503);
    return reply({ ok: true, reportId: input.reportId }, 201);
  } catch { return reply({ ok: false }, 503); }
}
