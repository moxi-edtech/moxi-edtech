import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
const uuid = z.string().uuid();
const input = z.object({
  ano_letivo_id: uuid,
  diretor_turma_id: uuid.nullable(),
  expected_diretor_turma_id: uuid.nullable(),
}).strict();
const managers = ["admin","admin_escola","admin_financeiro","admin_secretaria","admin_secretario","diretor","staff_admin"];

function reply(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function context(req: Request, turmaId: string) {
  const db = await supabaseServerTyped<any>();
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return { response: reply({ ok: false, error: "Não autenticado" }, 401) } as const;
  if (!uuid.safeParse(turmaId).success) return { response: reply({ ok: false, error: "Turma inválida" }, 400) } as const;
  const escola = await resolveEscolaIdForUser(db, user.id, new URL(req.url).searchParams.get("escola_id"));
  if (!escola) return { response: reply({ ok: false, error: "Escola não encontrada" }, 403) } as const;
  const { data: membership, error: roleError } = await db.from("escola_users").select("papel")
    .eq("escola_id", escola).eq("user_id", user.id).in("papel", managers).limit(1).maybeSingle();
  if (roleError) return { response: reply({ ok: false, error: "Não foi possível verificar as permissões" }, 503) } as const;
  if (!membership) return { response: reply({ ok: false, error: "Sem permissão" }, 403) } as const;
  return { db, escola } as const;
}

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const ctx = await context(req, id);
    if ("response" in ctx) return ctx.response;
    const { data, error } = await ctx.db.from("turmas").select("ano_letivo_id,diretor_turma_id")
      .eq("escola_id", ctx.escola).eq("id", id).maybeSingle();
    if (error) return reply({ ok: false, error: "Não foi possível carregar a turma" }, 503);
    if (!data) return reply({ ok: false, error: "Turma não encontrada" }, 404);
    const query = new URL(req.url).searchParams;
    if (query.get("candidates") !== "1") return reply({ ok: true, ...data });
    const q = (query.get("q") ?? "").trim();
    const offset = Number(query.get("offset") ?? 0);
    if (q.length > 100 || !Number.isInteger(offset) || offset < 0 || offset > 100000)
      return reply({ ok: false, error: "Pesquisa inválida" }, 400);
    const { data: candidates, error: candidateError } = await ctx.db.rpc("list_class_director_candidates", {
      p_escola_id: ctx.escola, p_query: q, p_offset: offset,
    });
    if (candidateError || !Array.isArray(candidates)) return reply({ ok: false, error: "Não foi possível carregar os professores" }, candidateError?.code === "42501" ? 403 : 503);
    return reply({ ok: true, items: candidates.slice(0, 30), has_more: candidates.length > 30 });
  } catch { return reply({ ok: false, error: "Não foi possível carregar a turma" }, 500); }
}

export async function PUT(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const ctx = await context(req, id);
    if ("response" in ctx) return ctx.response;
    const parsed = input.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return reply({ ok: false, error: "Dados da atribuição inválidos" }, 400);
    const { data, error } = await ctx.db.rpc("set_class_director_atomic", {
      p_escola_id: ctx.escola, p_ano_letivo_id: parsed.data.ano_letivo_id,
      p_turma_id: id, p_professor_id: parsed.data.diretor_turma_id,
      p_expected_professor_id: parsed.data.expected_diretor_turma_id,
    });
    if (error) {
      const messages: Record<string, [number, string]> = {
        "42501": [403, "Sem permissão"],
        "P0002": [404, "Turma não encontrada"],
        "40001": [409, "A atribuição foi alterada. Actualize e tente novamente."],
        "23514": [409, "Professor, turma ou ano lectivo indisponível para esta atribuição."],
        "22023": [400, "Dados da atribuição inválidos"],
      };
      const [status, message] = messages[error.code] ?? [500, "Não foi possível guardar a atribuição"];
      return reply({ ok: false, error: message }, status);
    }
    return reply({ ok: true, ...data });
  } catch { return reply({ ok: false, error: "Não foi possível guardar a atribuição" }, 500); }
}
