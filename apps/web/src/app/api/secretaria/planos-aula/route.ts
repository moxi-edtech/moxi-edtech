import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { authorizePedagogicalOperation } from "@/lib/escola/disciplinas";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const ROLES = ["secretaria", "admin_secretaria", "admin_escola", "admin_financeiro", "admin", "staff_admin", "diretor"] as const;
const ReviewSchema = z.object({ status: z.enum(["aprovado", "devolvido", "arquivado"]), returned_reason: z.string().trim().max(2000).nullable().optional() });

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
  const authz = await authorizePedagogicalOperation(supabase, escolaId, auth.user.id, "lessons.review", ROLES);
  return { supabase, user: auth.user, escolaId, authz };
}

export async function GET(req: Request) {
  const { supabase, user, escolaId, authz } = await context(req);
  if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
  if (!authz?.allowed) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
  const requestId = new URL(req.url).searchParams.get("requestId");
  const page = z.coerce.number().int().min(1).max(10000).safeParse(new URL(req.url).searchParams.get("page") ?? 1);
  if (!page.success) return NextResponse.json({ ok: false, error: "Página inválida." }, { status: 400 });
  if (requestId && !z.string().uuid().safeParse(requestId).success) return NextResponse.json({ ok: false, error: "Pedido inválido." }, { status: 400 });
  let list = supabase.from("planos_aula").select("id, data, status, tema, objetivos, returned_reason, professor_id, turma_disciplina_id, created_at, updated_at").eq("escola_id", escolaId).in("status", new URL(req.url).searchParams.get("pending") === "1" ? ["enviado"] : ["enviado", "devolvido"]);
  if (requestId) list = list.eq("id", requestId);
  const offset = (page.data - 1) * 50;
  const { data, error } = await list.order("updated_at", { ascending: false }).order("id").range(offset, offset + 49);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, items: data ?? [], page: { offset, limit: 50, nextOffset: data?.length === 50 ? offset + 50 : null } });
}

export async function PATCH(req: Request) {
  const { supabase, user, escolaId, authz } = await context(req);
  if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
  if (!authz?.allowed) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
  const parsed = ReviewSchema.safeParse(await req.json().catch(() => ({})));
  const id = new URL(req.url).searchParams.get("id");
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return NextResponse.json({ ok: false, error: "Informe o plano e um estado válido" }, { status: 400 });
  if (parsed.data.status === "devolvido" && !parsed.data.returned_reason) return NextResponse.json({ ok: false, error: "Informe o motivo da devolução" }, { status: 400 });
  const update = supabase.from("planos_aula").update({ status: parsed.data.status, returned_reason: parsed.data.status === "devolvido" ? parsed.data.returned_reason : null, approved_by: parsed.data.status === "aprovado" ? user.id : null, approved_at: parsed.data.status === "aprovado" ? new Date().toISOString() : null, updated_at: new Date().toISOString() }).eq("id", id).eq("escola_id", escolaId);
  const pendingOnly = authz.pedagogical || new URL(req.url).searchParams.get("pending") === "1";
  const { data, error } = await (pendingOnly ? update.eq("status", "enviado") : update).select("id, status, returned_reason, approved_at, updated_at").maybeSingle();
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
  if (!data) return NextResponse.json({ ok: false, error: pendingOnly ? "Plano não encontrado ou já decidido." : "Plano não encontrado" }, { status: pendingOnly ? 409 : 404 });
  return NextResponse.json({ ok: true, item: data });
}
