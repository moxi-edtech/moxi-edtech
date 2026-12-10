import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const ROLES = ["secretaria", "admin_secretaria", "admin_escola", "admin_financeiro", "admin", "staff_admin", "diretor"] as const;
const ReviewSchema = z.object({ status: z.enum(["aprovado", "devolvido", "arquivado"]), motivo_decisao: z.string().trim().min(5).max(2000), expected_updated_at: z.string().datetime({ offset: true }) });

async function context(req: Request) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { supabase, user: null, escolaId: null, authz: null };
  const scope = new URL(req.url).searchParams;
  const actor = scope.get("actor");
  const school = scope.get("school");
  if ((actor !== null || school !== null) && (!actor || !school || actor !== auth.user.id)) return { supabase, user: auth.user, escolaId: null, authz: null };
  const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id, school);
  if (!escolaId) return { supabase, user: auth.user, escolaId: null, authz: null };
  const authz = await requireRoleInSchool({ supabase, escolaId, roles: [...ROLES] });
  return { supabase, user: auth.user, escolaId, authz };
}

export async function GET(req: Request) {
  const { supabase, user, escolaId, authz } = await context(req);
  if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
  if (authz?.error) return authz.error;
  const requestId = new URL(req.url).searchParams.get("requestId");
  if (requestId && !z.string().uuid().safeParse(requestId).success) return NextResponse.json({ ok: false, error: "Pedido inválido." }, { status: 400 });
  let list = supabase.from("planos_aula").select("id, data, status, tema, objetivos, returned_reason, professor_id, turma_disciplina_id, created_at, updated_at").eq("escola_id", escolaId).in("status", new URL(req.url).searchParams.get("pending") === "1" ? ["enviado"] : ["enviado", "devolvido"]);
  if (requestId) list = list.eq("id", requestId);
  const { data, error } = await list.order("updated_at", { ascending: false }).limit(100);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, items: data ?? [] });
}

export async function PATCH(req: Request) {
  const { supabase, user, escolaId, authz } = await context(req);
  if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
  if (authz?.error) return authz.error;
  const parsed = ReviewSchema.safeParse(await req.json().catch(() => ({})));
  const id = new URL(req.url).searchParams.get("id");
  if (!id || !z.string().uuid().safeParse(id).success || !parsed.success) return NextResponse.json({ ok: false, error: "Informe o plano, a revisão consultada e o motivo da decisão." }, { status: 400 });
  const { data, error } = await supabase.rpc("klasse_decidir_plano_aula_v1", {
    p_escola_id: escolaId, p_id: id, p_status: parsed.data.status, p_reason: parsed.data.motivo_decisao,
    p_expected_updated_at: parsed.data.expected_updated_at,
  });
  if (error) {
    const status = error.code === "42501" ? 403 : ["PT409","40001"].includes(error.code) ? 409 : error.code === "22023" ? 400 : 503;
    return NextResponse.json({ ok: false, error: status === 409 ? "Plano alterado ou já decidido. Actualize a revisão." : status === 403 ? "Sem autorização para decidir." : status === 400 ? "Informe um motivo válido." : "Não foi possível decidir o plano." }, { status });
  }
  if (!data) return NextResponse.json({ ok: false, error: "Decisão não confirmada." }, { status: 503 });
  return NextResponse.json({ ok: true, item: data });
}
