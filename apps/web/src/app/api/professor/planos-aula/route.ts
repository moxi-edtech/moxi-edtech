import { resolveProfessorAcademicContext } from "@/lib/professor/resolveProfessorAcademicContext";
import { NextResponse } from "next/server";
import { PlanSchema } from "@/lib/professor/lesson-plan-schema";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
export const revalidate = 0;

async function getContext(supabase: any, userId: string, turmaId: string, disciplinaId: string) {
  const escolaId = await resolveEscolaIdForUser(supabase, userId);
  if (!escolaId) return { error: NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 }) };
  const assignment = await resolveProfessorAcademicContext({ supabase, escolaId, userId, turmaId, disciplinaId, requireActiveYear: true });
  if (!assignment) return { error: NextResponse.json({ ok: false, error: "Professor não atribuído a esta disciplina" }, { status: 403 }) };
  return { escolaId, professorId: assignment.professorId, turmaDisciplinaId: assignment.turmaDisciplinaId };
}

export async function GET(req: Request) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id);
  if (!escolaId) return NextResponse.json({ ok: true, items: [] });
  const { data: professor } = await supabase.from("professores").select("id").eq("escola_id", escolaId).eq("profile_id", auth.user.id).maybeSingle();
  if (!professor?.id) return NextResponse.json({ ok: false, error: "Professor não encontrado" }, { status: 403 });
  const date = new URL(req.url).searchParams.get("data");
  let query = supabase.from("planos_aula").select("*").eq("escola_id", escolaId).eq("professor_id", professor.id).order("data", { ascending: false }).limit(100);
  if (date) query = query.eq("data", date);
  const { data, error } = await query;
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  const rows = (data ?? []) as Array<any>;
  const tdIds = Array.from(new Set(rows.map((row) => row.turma_disciplina_id).filter(Boolean)));
  const { data: tdRows } = tdIds.length ? await supabase.from("turma_disciplinas").select("id, turma_id, curso_matriz_id").eq("escola_id", escolaId).in("id", tdIds) : { data: [] };
  const matrizIds = Array.from(new Set((tdRows ?? []).map((row: any) => row.curso_matriz_id).filter(Boolean)));
  const { data: matrizRows } = matrizIds.length ? await supabase.from("curso_matriz").select("id, disciplina_id").eq("escola_id", escolaId).in("id", matrizIds) : { data: [] };
  const tdMap = new Map((tdRows ?? []).map((row: any) => [row.id, row]));
  const matrizMap = new Map((matrizRows ?? []).map((row: any) => [row.id, row.disciplina_id]));
  return NextResponse.json({ ok: true, items: rows.map((row) => {
    const td = tdMap.get(row.turma_disciplina_id);
    return { ...row, turma_id: td?.turma_id ?? null, disciplina_id: td ? matrizMap.get(td.curso_matriz_id) ?? null : null };
  }) });
}

export async function POST(req: Request) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  const parsed = PlanSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Verifique os campos assinalados no plano.", fieldErrors: parsed.error.flatten().fieldErrors }, { status: 400 });
  if (parsed.data.id && !parsed.data.expected_updated_at) return NextResponse.json({ ok:false,error:"Reabra o plano antes de editar." },{status:409});
  const context = await getContext(supabase, auth.user.id, parsed.data.turma_id, parsed.data.disciplina_id);
  if (context.error) return context.error;
  const { escolaId, professorId, turmaDisciplinaId } = context;
  const payload = { escola_id: escolaId, aula_id: parsed.data.aula_id ?? null, turma_disciplina_id: turmaDisciplinaId, professor_id: professorId, data: parsed.data.data, status: parsed.data.status, ...Object.fromEntries(Object.entries(parsed.data).filter(([key]) => !["id", "expected_updated_at", "turma_id", "disciplina_id", "aula_id", "data", "status"].includes(key))), created_by: auth.user.id, updated_at: new Date().toISOString(), submitted_at: parsed.data.status === "enviado" ? new Date().toISOString() : null };
  const query = parsed.data.id
    ? supabase.from("planos_aula").update(payload).eq("id", parsed.data.id).eq("escola_id", escolaId).eq("professor_id", professorId).in("status", ["rascunho", "devolvido"]).eq("updated_at", parsed.data.expected_updated_at!).select("*").maybeSingle()
    : supabase.from("planos_aula").insert(payload).select("*").single();
  const { data, error } = await query;
  if (error?.code === "23505") return NextResponse.json({ ok: false, error: "Já existe um plano para esta turma, disciplina e data. Consulte Os meus planos antes de continuar." }, { status: 409 });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
  if (!data) return NextResponse.json({ ok: false, error: "O plano já não está disponível para edição. Consulte Os meus planos e confirme o estado actual." }, { status: 409 });
  return NextResponse.json({ ok: true, item: data });
}
