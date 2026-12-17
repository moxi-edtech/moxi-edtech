import { NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const bodySchema = z.object({
  confirmado: z.literal(true),
  agregado_id: z.string().uuid().optional(),
  aluno_id: z.string().uuid().optional(),
  alunos_ids: z.array(z.string().uuid()).min(1).max(13).refine(ids=>new Set(ids).size===ids.length).optional(),
  nome: z.string().trim().min(2).max(160).optional(),
  telefone: z.string().trim().max(40).optional().nullable(),
});

async function context(requestedId: string) {
  const supabase = await createRouteClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { supabase, escolaId: null, error: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }) };
  const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id, requestedId);
  if (!escolaId) return { supabase, escolaId: null, error: NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 }) };
  const { data: role } = await supabase.rpc("user_has_role_in_school", { p_escola_id: escolaId, p_roles: ["admin_escola", "admin", "secretaria", "financeiro", "admin_financeiro", "staff_admin"] });
  if (!role) return { supabase, escolaId: null, error: NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 }) };
  return { supabase, escolaId, error: null };
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, escolaId, error } = await context(id);
  if (error || !escolaId) return error;
  // Stable keyset traversal for the existing aggregate directory.
  const pageSize = 500;
  type Group = { id: string; nome: string; telefone: string | null; financeiro_agregados_membros?: unknown[] };
  async function collect<T extends { id: string }>(load: (cursor: string | null) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
    const all: T[] = [];
    let cursor: string | null = null;
    for (;;) {
      const page = await load(cursor);
      if (page.error) throw new Error(page.error.message);
      const rows = page.data ?? [];
      if (rows.length === 0) return all;
      all.push(...rows);
      const last = rows[rows.length - 1].id;
      if (last === cursor) throw new Error("Cursor inválido");
      cursor = last;
    }
  }
  const paramsQuery = new URL(request.url).searchParams;
  const view = paramsQuery.get("view") ?? "groups";
  const cursor = paramsQuery.get("cursor");
  const studentId = paramsQuery.get("aluno_id");
  const q = (paramsQuery.get("q") ?? "").trim().slice(0,100);
  const searchBy = paramsQuery.get("search_by") ?? "aluno";
  if (!["aluno", "encarregado", "telefone"].includes(searchBy)) return NextResponse.json({ok:false,error:"Tipo de pesquisa inválido."},{status:400});
  if (!["groups","students","suggestions"].includes(view) || (cursor && !z.string().uuid().safeParse(cursor).success) || (view==="suggestions" && !z.string().uuid().safeParse(studentId).success)) {
    return NextResponse.json({ok:false,error:"Pesquisa inválida."},{status:400});
  }
  const respond = (data: object) => NextResponse.json({ok:true,...data},{headers:{"Cache-Control":"no-store"}});
  try {
    if (view === "students") {
      let query = supabase.from("alunos").select("id, nome, nome_completo, encarregado_nome, encarregado_telefone, responsavel_nome, responsavel_contato, responsavel, telefone_responsavel").eq("escola_id", escolaId).is("deleted_at",null).order("id").limit(51);
      if (cursor) query = query.gt("id",cursor);
      if (q) query = query.ilike(searchBy === "encarregado" ? "encarregado_nome" : searchBy === "telefone" ? "encarregado_telefone" : "nome", "%" + q.replace(/[\\%_]/g, (character) => "\\" + character) + "%");
      const {data,error: pageError}=await query;
      if (pageError) throw pageError;
      const rows=data??[];
      return respond({alunos:rows.slice(0,50),next_cursor:rows.length>50?rows[49].id:null});
    }
    if (view === "suggestions") {
      const { data, error: suggestionError } = await (supabase as any).rpc("klasse_sugerir_irmaos_v1", {
        p_escola_id: escolaId, p_aluno_id: studentId,
      });
      if (suggestionError) throw suggestionError;
      return respond({sugestoes:data??[]});
    }
    const groups=await collect<Group>(after => {
      let query = (supabase as any).from("financeiro_agregados_familiares").select("id, nome, telefone, financeiro_agregados_membros!financeiro_agregados_membros_agregado_id_fkey(aluno_id, alunos!financeiro_agregados_membros_aluno_id_fkey(id, nome, nome_completo))").eq("escola_id", escolaId).order("id").limit(pageSize);
      if (after) query = query.gt("id", after);
      return query;
    });
    groups.sort((a,b) => a.nome.localeCompare(b.nome, "pt"));
    return respond({agregados:groups});
  } catch (error) {
    console.error("family directory fetch failed", { view, error });
    return NextResponse.json({ ok: false, error: view === "students" ? "Não foi possível pesquisar alunos. Tente novamente." : view === "suggestions" ? "Não foi possível consultar possíveis irmãos. Confirme o vínculo manualmente." : "Não foi possível carregar os agregados familiares. Tente novamente.", code: view === "students" ? "FAMILY_STUDENT_LOOKUP_FAILED" : view === "suggestions" ? "FAMILY_SUGGESTIONS_FAILED" : "FAMILY_DIRECTORY_FAILED" }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, escolaId, error } = await context(id);
  if (error || !escolaId) return error;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || (!parsed.data.aluno_id && !parsed.data.alunos_ids) || (parsed.data.aluno_id && parsed.data.alunos_ids)) return NextResponse.json({ ok: false, error: "Seleccione os alunos e confirme a família." }, { status: 400 });
  const ids = parsed.data.alunos_ids ?? [parsed.data.aluno_id!];
  const { data, error: mutationError } = await (supabase as any).rpc("klasse_associar_agregado_lote_v1", {
    p_escola_id: escolaId, p_alunos: ids,
    p_agregado_id: parsed.data.agregado_id ?? null, p_confirmado: parsed.data.confirmado,
    p_nome: parsed.data.nome ?? null, p_telefone: parsed.data.telefone ?? null,
  });
  if (mutationError) {
    console.error("family association failed", mutationError);
    if (mutationError.code === "PGRST202" || mutationError.code === "42883") return NextResponse.json({ok:false,error:"A associação familiar está temporariamente indisponível. Nenhuma alteração foi guardada."},{status:503});
    const status = mutationError.code === "42501" ? 403 : mutationError.code === "23505" ? 409 : mutationError.code === "22023" ? 400 : 500;
    return NextResponse.json({ ok: false, error: status === 409 ? "Este aluno já pertence a um agregado familiar." : status === 403 ? "Não tem autorização para associar alunos nesta escola." : status === 400 ? "Confirme os dados da família e se todos os alunos continuam disponíveis." : "Não foi possível associar o aluno." }, { status });
  }
  return NextResponse.json(data);
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, escolaId, error } = await context(id);
  if (error || !escolaId) return error;
  const parsed = z.object({ agregado_id: z.string().uuid(), aluno_id: z.string().uuid(), confirmado: z.literal(true) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Confirme a remoção do aluno." }, { status: 400 });
  const { data, error: mutationError } = await (supabase as any).rpc("klasse_alterar_agregado_v1", {
    p_escola_id: escolaId, p_aluno_id: parsed.data.aluno_id, p_agregado_id: parsed.data.agregado_id,
    p_confirmado: parsed.data.confirmado, p_remover: true,
  });
  if (mutationError) {
    console.error("family removal failed", mutationError);
    const status = mutationError.code === "42501" ? 403 : mutationError.code === "23505" ? 409 : mutationError.code === "22023" ? 400 : 500;
    return NextResponse.json({ ok: false, error: "Não foi possível remover o aluno do agregado." }, { status });
  }
  return NextResponse.json(data);
}
