import { NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { suggestFamilyMembers } from "@/lib/aluno/family-suggestions";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const bodySchema = z.object({
  confirmado: z.literal(true),
  agregado_id: z.string().uuid().optional(),
  aluno_id: z.string().uuid().optional(),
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
  // Stable keyset traversal avoids PostgREST's default row cap and cross-page
  // false negatives. Keep raw family evidence on the server.
  const pageSize = 500;
  type Student = { id: string; nome: string | null; nome_completo: string | null; pai_nome: string | null; mae_nome: string | null; encarregado_nome: string | null; encarregado_telefone: string | null };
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
  const view = paramsQuery.get("view") ?? "full";
  const cursor = paramsQuery.get("cursor");
  const studentId = paramsQuery.get("aluno_id");
  const q = (paramsQuery.get("q") ?? "").trim().slice(0,100);
  if ((cursor && !z.string().uuid().safeParse(cursor).success) || (view==="suggestions" && !z.string().uuid().safeParse(studentId).success)) {
    return NextResponse.json({ok:false,error:"Pesquisa inválida."},{status:400});
  }
  const respond = (data: object) => NextResponse.json({ok:true,...data},{headers:{"Cache-Control":"no-store"}});
  try {
    if (view === "students") {
      let query = supabase.from("alunos").select("id, nome, nome_completo").eq("escola_id", escolaId).is("deleted_at",null).order("id").limit(51);
      if (cursor) query = query.gt("id",cursor);
      if (q) query = query.ilike("nome", "%" + q.replace(/[\\%_]/g, "\\$&") + "%");
      const {data,error: pageError}=await query;
      if (pageError) throw pageError;
      const rows=data??[];
      return respond({alunos:rows.slice(0,50),next_cursor:rows.length>50?rows[49].id:null});
    }
    const loadStudents = () => collect<Student>(after => {
      let query = supabase.from("alunos").select("id, nome, nome_completo, encarregado_nome, encarregado_telefone, pai_nome, mae_nome").eq("escola_id", escolaId).is("deleted_at", null).order("id").limit(pageSize);
      if (after) query = query.gt("id", after);
      return query;
    });
    if (view === "suggestions") {
      const students=await loadStudents();
      const matches=suggestFamilyMembers(students)[studentId!]??[];
      const byId=new Map(students.map(s=>[s.id,s]));
      return respond({sugestoes:matches.map(match=>({ ...match, nome:byId.get(match.aluno_id)?.nome_completo || byId.get(match.aluno_id)?.nome || "Aluno" }))});
    }
    const groups=await collect<Group>(after => {
      let query = (supabase as any).from("financeiro_agregados_familiares").select("id, nome, telefone, financeiro_agregados_membros(aluno_id, alunos(id, nome, nome_completo))").eq("escola_id", escolaId).order("id").limit(pageSize);
      if (after) query = query.gt("id", after);
      return query;
    });
    groups.sort((a,b) => a.nome.localeCompare(b.nome, "pt"));
    if (view === "groups") return respond({agregados:groups});
    // Backwards-compatible legacy response; current UI uses separate views.
    const students=await loadStudents();
    students.sort((a,b) => (a.nome_completo || a.nome || "").localeCompare(b.nome_completo || b.nome || "", "pt"));
    return respond({agregados:groups,alunos:students.map(({id,nome,nome_completo})=>({id,nome,nome_completo})),sugestoes:suggestFamilyMembers(students)});
  } catch (error) {
    console.error("family directory fetch failed", error);
    return NextResponse.json({ ok: false, error: "Não foi possível carregar os agregados familiares." }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, escolaId, error } = await context(id);
  if (error || !escolaId) return error;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !parsed.data.aluno_id) return NextResponse.json({ ok: false, error: "Aluno obrigatório." }, { status: 400 });
  const { data, error: mutationError } = await (supabase as any).rpc("klasse_alterar_agregado_v1", {
    p_escola_id: escolaId, p_aluno_id: parsed.data.aluno_id,
    p_agregado_id: parsed.data.agregado_id ?? null, p_confirmado: parsed.data.confirmado,
    p_nome: parsed.data.nome ?? null, p_telefone: parsed.data.telefone ?? null,
  });
  if (mutationError) {
    console.error("family association failed", mutationError);
    const status = mutationError.code === "42501" ? 403 : mutationError.code === "23505" ? 409 : mutationError.code === "22023" ? 400 : 500;
    return NextResponse.json({ ok: false, error: status === 409 ? "Este aluno já pertence a um agregado familiar." : status === 400 ? "Confirme os dados da família." : "Não foi possível associar o aluno." }, { status });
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
