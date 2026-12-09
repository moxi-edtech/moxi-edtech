import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { ACADEMIC_ACTION_ROLES } from "@/lib/portal-actions/academic";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const ROLES = ACADEMIC_ACTION_ROLES;
  const Body = z.object({ id: z.string().uuid(), status: z.enum(["APROVADO", "REJEITADO", "EXPIRADO"]), motivo_decisao: z.string().trim().max(1000).nullable().optional() });

export async function GET(req: Request) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  const scope = new URL(req.url).searchParams;
  const actor = scope.get("actor");
  const school = scope.get("school");
  if ((actor !== null || school !== null) && (!actor || !school || actor !== auth.user.id)) return NextResponse.json({ ok: false, error: "Contexto de acesso alterado." }, { status: 403 });
  const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id, school);
  if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
  const authz = await requireRoleInSchool({ supabase, escolaId, roles: [...ROLES] });
  if (authz.error) return authz.error;
  const requestedStatus = new URL(req.url).searchParams.get("status") ?? "PENDENTE";
  if (requestedStatus !== "PENDENTE" && requestedStatus !== "APROVADO") {
    return NextResponse.json({ ok: false, error: "Estado inválido." }, { status: 400 });
  }
  const requestId = scope.get("requestId");
  if (requestId && !z.string().uuid().safeParse(requestId).success) return NextResponse.json({ ok: false, error: "Pedido inválido." }, { status: 400 });
  let list = supabase.from("excecoes_pauta").select("id, turma_id, disciplina_id, trimestre, status, motivo, expira_em, created_at, solicitado_por", { count: "exact" }).eq("escola_id", escolaId).eq("status", requestedStatus);
  if (requestId) list = list.eq("id", requestId);
  const { data, error, count } = await list.order("created_at", { ascending: true }).limit(100);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  const rows = data ?? [];
  const turmaIds = [...new Set(rows.map((item: any) => item.turma_id))];
  const disciplinaIds = [...new Set(rows.map((item: any) => item.disciplina_id))];
  const userIds = [...new Set(rows.map((item: any) => item.solicitado_por).filter(Boolean))];
  const [{ data: turmas }, { data: disciplinas }, { data: profiles }] = await Promise.all([
    turmaIds.length ? supabase.from("turmas").select("id, nome").eq("escola_id", escolaId).in("id", turmaIds) : Promise.resolve({ data: [] }),
    disciplinaIds.length ? supabase.from("disciplinas_catalogo").select("id, nome").eq("escola_id", escolaId).in("id", disciplinaIds) : Promise.resolve({ data: [] }),
    userIds.length ? supabase.from("profiles").select("user_id, nome").eq("escola_id", escolaId).in("user_id", userIds) : Promise.resolve({ data: [] }),
  ]);
  const turmaNames = new Map((turmas ?? []).map((row: any) => [row.id, row.nome]));
  const disciplinaNames = new Map((disciplinas ?? []).map((row: any) => [row.id, row.nome]));
  const profileNames = new Map((profiles ?? []).map((row: any) => [row.user_id, row.nome]));
  return NextResponse.json({ ok: true, total: count ?? rows.length, partial: (count ?? 0) > rows.length, items: rows.map((item: any) => ({ ...item, turma_nome: turmaNames.get(item.turma_id) ?? "Turma não identificada", disciplina_nome: disciplinaNames.get(item.disciplina_id) ?? "Disciplina não identificada", professor_nome: profileNames.get(item.solicitado_por) ?? "Professor não identificado" })) });
}

export async function PATCH(req: Request) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  const scope = new URL(req.url).searchParams;
  const actor = scope.get("actor");
  const school = scope.get("school");
  if ((actor !== null || school !== null) && (!actor || !school || actor !== auth.user.id)) return NextResponse.json({ ok: false, error: "Contexto de acesso alterado." }, { status: 403 });
  const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id, school);
  if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
  const authz = await requireRoleInSchool({ supabase, escolaId, roles: [...ROLES] });
  if (authz.error) return authz.error;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Dados inválidos" }, { status: 400 });
  if ((parsed.data.status === "REJEITADO" || parsed.data.status === "EXPIRADO") &&
      (!parsed.data.motivo_decisao || parsed.data.motivo_decisao.trim().length < 5)) {
    return NextResponse.json({ ok: false, error: "Indica o motivo da decisão (mínimo 5 caracteres)." }, { status: 400 });
  }
  const { data, error } = await supabase.from("excecoes_pauta").update({ status: parsed.data.status, aprovado_por: auth.user.id, decidido_em: new Date().toISOString(), decisao_motivo: parsed.data.motivo_decisao || null, expira_em: parsed.data.status === "APROVADO" ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() : new Date().toISOString() }).eq("id", parsed.data.id).eq("escola_id", escolaId).eq("status", parsed.data.status === "EXPIRADO" ? "APROVADO" : "PENDENTE").select("id, status, expira_em, decidido_em, decisao_motivo").maybeSingle();
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
  if (!data) return NextResponse.json({ ok: false, error: "Solicitação não encontrada ou já decidida." }, { status: 409 });
  return NextResponse.json({ ok: true, item: data });
}
