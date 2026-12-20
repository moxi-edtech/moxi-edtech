import { reportProfessor404 } from "@/lib/server/professor-http-404";
import { resolveProfessorAcademicContext } from "@/lib/professor/resolveProfessorAcademicContext";
import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { resolveAcademicYearContext, AcademicYearContextError } from "@/lib/academic-year/context";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>();
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    const searchParams = new URL(req.url).searchParams;
    const direction = searchParams.get("scope") === "direccao";
    const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id, searchParams.get("escola_id"));
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
    const { id: turmaId } = await ctx.params;
    const academicContext = await resolveAcademicYearContext(supabase, { userId: auth.user.id, requestedEscolaId: escolaId, requestedAcademicYearId: searchParams.get("ano_letivo_id"), operation: "READ" });
    const stillDirected = async () => {
      const { data, error } = await supabase.rpc("read_my_directed_classes", {
        p_escola_id: escolaId, p_ano_letivo_id: academicContext.anoLetivoId,
      });
      if (error) throw error;
      return Array.isArray(data) && data.length <= 200 && data.some((row: { id: string }) => row.id === turmaId);
    };
    const directionReply = async (body:object) => {
      if (direction && !(await stillDirected())) return NextResponse.json({ok:false,error:"Sem permissão"},{status:403,headers:{"Cache-Control":"private, no-store"}});
      return NextResponse.json(body,{headers:{"Cache-Control":"private, no-store"}});
    };
    if (direction) {
      if (academicContext.status !== "ACTIVE" || academicContext.warnings?.length)
        return NextResponse.json({ ok: false, error: "Contexto de direcção inválido" }, { status: 403 });
      if (!(await stillDirected()))
        return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    }
    const assignment = direction ? null : await resolveProfessorAcademicContext({ supabase, escolaId, userId: auth.user.id, turmaId,
      anoLetivoId: academicContext.anoLetivoId });
    if (!direction && !assignment) return NextResponse.json({ ok: false, error: "Professor não atribuído à turma" }, { status: 403 });
    const { data: turma, error: turmaError } = await supabase.from("turmas").select("id, nome, session_id").eq("id", turmaId).eq("escola_id", escolaId).eq("session_id", academicContext.anoLetivoId).maybeSingle();
    if (turmaError) throw turmaError;
    if (!turma) return reportProfessor404(escolaId, "/api/professor/turmas/[id]/horario", NextResponse.json({ ok: false, error: "Turma não encontrada no ano letivo ativo" }, { status: 404 }));
    const { data: versao, error: versaoError } = await supabase.from("horario_versoes").select("id, publicado_em").eq("escola_id", escolaId).eq("turma_id", turmaId).eq("status", "publicada").order("publicado_em", { ascending: false }).limit(1).maybeSingle();
    if (versaoError) throw versaoError;
    if (!versao) return directionReply({ ok: true, context: academicContext, turma, publicado: false, items: [] });
    const { data: quadro, error } = await supabase.from("quadro_horarios").select("slot_id, disciplina_id, professor_id, sala_id").eq("escola_id", escolaId).eq("turma_id", turmaId).eq("versao_id", versao.id).limit(100);
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    if (direction && (quadro ?? []).length >= 100) return NextResponse.json({ ok: false, error: "Horário incompleto" }, { status: 409 });
    const slotIds = [...new Set<string>((quadro ?? []).map((row: any) => row.slot_id).filter(Boolean))];
    const disciplinaIds = [...new Set<string>((quadro ?? []).map((row: any) => row.disciplina_id).filter(Boolean))];
    const salaIds = [...new Set<string>((quadro ?? []).map((row: any) => row.sala_id).filter(Boolean))];
    if (!(quadro ?? []).length) return directionReply({ ok: true, context: academicContext, turma, publicado: true, versao_id: versao.id, publicado_em: versao.publicado_em, items: [] });
    const [slotsRes, disciplinasRes, salasRes] = await Promise.all([
      supabase.from("horario_slots").select("id, dia_semana, ordem, inicio, fim, is_intervalo").eq("escola_id", escolaId).in("id", slotIds),
      supabase.from("disciplinas_catalogo").select("id, nome").eq("escola_id", escolaId).in("id", disciplinaIds),
      salaIds.length ? supabase.from("salas").select("id, nome").eq("escola_id", escolaId).in("id", salaIds) : Promise.resolve({ data: [], error: null }),
    ]);
    if (slotsRes.error || disciplinasRes.error || salasRes.error) throw new Error("Não foi possível consultar os detalhes do horário");
    const slots = slotsRes.data, disciplinas = disciplinasRes.data, salas = salasRes.data;
    const slotMap = new Map((slots ?? []).map((row: { id: string; dia_semana: number; ordem: number; inicio: string; fim: string; is_intervalo: boolean | null }) => [row.id, row] as const));
    const disciplinaMap = new Map((disciplinas ?? []).map((row: { id: string; nome: string | null }) => [row.id, row.nome] as const));
    const salaMap = new Map((salas ?? []).map((row: { id: string; nome: string | null }) => [row.id, row.nome] as const));
    if (direction && (slotIds.some(id=>!slotMap.has(id)) || disciplinaIds.some(id=>!disciplinaMap.has(id)) || salaIds.some(id=>!salaMap.has(id))))
      return NextResponse.json({ok:false,error:"Horário incompleto"},{status:503,headers:{"Cache-Control":"private, no-store"}});
    const items = (quadro ?? []).map((row: any) => { const slot = slotMap.get(row.slot_id); return slot && !slot.is_intervalo ? { ...row, ...slot, disciplina_nome: disciplinaMap.get(row.disciplina_id) ?? "Disciplina", sala_nome: row.sala_id ? salaMap.get(row.sala_id) ?? null : null } : null; }).filter(Boolean).sort((a: any, b: any) => Number(a.dia_semana) - Number(b.dia_semana) || String(a.inicio).localeCompare(String(b.inicio)));
    return directionReply({ ok: true, context: academicContext, turma, publicado: true, versao_id: versao.id, publicado_em: versao.publicado_em, items });
  } catch (cause) {
    if (cause instanceof AcademicYearContextError) return NextResponse.json({ ok: false, error: cause.code, message: cause.message }, { status: cause.status });
    return NextResponse.json({ ok: false, error: cause instanceof Error ? cause.message : String(cause) }, { status: 500 });
  }
}
