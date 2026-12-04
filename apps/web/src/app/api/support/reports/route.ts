import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { reportSchema, schoolParamSchema } from "@/lib/support/report-contract";
import { z } from "zod";

export const dynamic = "force-dynamic";
const reply = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const roles = ["admin", "admin_escola", "staff_admin", "diretor", "secretaria", "secretaria_financeiro", "admin_financeiro", "financeiro", "admin_secretaria", "admin_secretario", "professor"];
async function authorize(requested?: string) {
  const db = await supabaseServer();
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return { ok: false as const, response: reply({ok:false},401) };
  const school = await resolveEscolaIdForUser(db, user.id, requested);
  if (!school) return { ok: false as const, response: reply({ok:false},403) };
  const membership = await db.from("escola_users").select("papel").eq("escola_id",school).eq("user_id",user.id).in("papel",roles).limit(1);
  if(membership.error || !membership.data?.length) return {ok:false as const,response:reply({ok:false},403)};
  return {ok:true as const, db:db as unknown as SupabaseClient, school, user};
}
const listSchema=z.object({school:schoolParamSchema.optional(),page:z.coerce.number().int().min(0).max(1000)});
export async function GET(request:Request) {
  try {
    const params=new URL(request.url).searchParams;
    const parsed=listSchema.safeParse({school:params.get("school")??undefined,page:params.get("page")??"0"});
    if(!parsed.success)return reply({ok:false},400);
    const auth=await authorize(parsed.data.school);if(!auth.ok)return auth.response;
    const pageSize=20;
    const result=await auth.db.from("support_reports").select("id,operation,category,subject,note,correlation_id,http_status,created_at,status").eq("escola_id",auth.school).eq("reporter_id",auth.user.id).order("created_at",{ascending:false}).order("id",{ascending:false}).range(parsed.data.page*pageSize,parsed.data.page*pageSize+pageSize);
    if(result.error)return reply({ok:false},503);
    const rows=result.data??[];
    return reply({ok:true,items:rows.slice(0,pageSize),more:rows.length>pageSize});
  } catch {return reply({ok:false},503);}
}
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
    const input = parsed.data;
    const auth=await authorize(input.schoolParam);if(!auth.ok)return auth.response;
    const result = await auth.db.from("support_reports").upsert({
      id: input.reportId, escola_id: auth.school, reporter_id: auth.user.id,
      operation: input.operation, correlation_id: input.correlationId ?? null,
      http_status: input.status ?? null, note: input.note || null,
      category: input.category ?? null, subject: input.subject ?? null,
    }, { onConflict: "escola_id,reporter_id,id", ignoreDuplicates: true });
    if (result.error) return reply({ ok: false }, result.error.code === "P0001" && result.error.message === "SUPPORT_RATE_LIMIT" ? 429 : result.error.code === "42501" ? 403 : 503);
    return reply({ ok: true, reportId: input.reportId }, 201);
  } catch { return reply({ ok: false }, 503); }
}
