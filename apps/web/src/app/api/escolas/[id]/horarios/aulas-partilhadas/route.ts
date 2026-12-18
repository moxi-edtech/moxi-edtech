import { NextResponse } from "next/server";
import { sharedLessonReadReceiptSchema, sharedLessonReadSchema, sharedLessonReceiptSchema, sharedLessonRpcArgs, sharedLessonWriteFailure, sharedLessonWriteSchema } from "@/lib/horarios/shared-lesson-write";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const headers = { "Cache-Control": "private, no-store" };
const fail = (status:number, code:string, error:string) => NextResponse.json({ok:false,code,error},{status,headers});

export async function GET(request: Request, context: {params: Promise<{id:string}>}) {
  try {
    const db = await supabaseServerTyped<any>();
    const auth = await db.auth.getUser();
    if (auth.error || !auth.data.user)
      return fail(401,"NO_SESSION","A sessão terminou. Inicie sessão novamente.");
    const { id } = await context.params;
    const school = await resolveEscolaIdForUser(db,auth.data.user.id,id,id);
    if (!school) return fail(403,"SHARED_LESSON_FORBIDDEN","Sem permissão para aceder a esta escola.");
    const params = new URL(request.url).searchParams;
    const parsed = sharedLessonReadSchema.safeParse({
      ano_letivo_id:params.get("ano_letivo_id"), turma_origem_id:params.get("turma_origem_id"),
      turma_par_id:params.get("turma_par_id"), disciplina_id:params.get("disciplina_id"),
    });
    if (!parsed.success) return fail(400,"SHARED_LESSON_INVALID","Seleccione duas turmas e uma disciplina.");
    const body = parsed.data;
    const {data,error}=await db.rpc("pedagogical_shared_lesson_read_v1",{
      p_school:school,p_year:body.ano_letivo_id,p_primary_turma:body.turma_origem_id,
      p_secondary_turma:body.turma_par_id,p_subject:body.disciplina_id,
    });
    if (error) {
      const failure=sharedLessonWriteFailure(error.code,error.message);
      return fail(failure.status,failure.code,failure.status>=500?"Não foi possível consultar a aula conjunta.":failure.error);
    }
    const receipt=sharedLessonReadReceiptSchema.safeParse(data);
    if (!receipt.success) return fail(502,"SHARED_LESSON_UNCONFIRMED","Não foi possível confirmar o estado da aula conjunta.");
    const group=receipt.data.group;
    const pair=[body.turma_origem_id,body.turma_par_id];
    // A joint lesson can hold more than these two classes; the anchor may be
    // a third class, so membership of both requested classes is the check.
    const memberIds=group?.members.map(member=>member.turma_id) ?? [];
    if (group && (group.subject_id !== body.disciplina_id || group.primary_turma_id === group.secondary_turma_id ||
      (memberIds.length
        ? !pair.every(turmaId=>memberIds.includes(turmaId))
        : !pair.includes(group.primary_turma_id) || !pair.includes(group.secondary_turma_id))))
      return fail(502,"SHARED_LESSON_UNCONFIRMED","Não foi possível confirmar o estado da aula conjunta.");
    return NextResponse.json({ok:true,data:receipt.data},{headers});
  } catch {
    return fail(500,"SHARED_LESSON_READ_ERROR","Não foi possível consultar a aula conjunta.");
  }
}

export async function POST(request: Request, context: {params: Promise<{id:string}>}) {
  try {
    const db = await supabaseServerTyped<any>();
    const auth = await db.auth.getUser();
    if (auth.error || !auth.data.user)
      return fail(401,"NO_SESSION","A sessão terminou. Inicie sessão novamente.");
    const { id } = await context.params;
    const school = await resolveEscolaIdForUser(db, auth.data.user.id, id, id);
    if (!school) return fail(403,"SHARED_LESSON_FORBIDDEN","Sem permissão para aceder a esta escola.");
    const parsed = sharedLessonWriteSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success)
      return fail(400,"SHARED_LESSON_INVALID","Verifique as turmas, a disciplina e os tempos seleccionados.");
    const body = parsed.data;
    if (body.expected_school_id !== school || body.expected_actor_id !== auth.data.user.id)
      return fail(409,"SHARED_LESSON_CONTEXT_CHANGED","A escola ou a sessão mudou. Reabra o quadro.");
    // Both-class authority, locks, published revisions and conflicts are decided
    // inside one authenticated DB transaction. Never fall back to two writes.
    const { data, error } = await db.rpc("pedagogical_shared_lesson_write_v1",sharedLessonRpcArgs(school,body));
    if (error) {
      const failure = sharedLessonWriteFailure(error.code,error.message);
      if (failure.status >= 500) console.error("shared lesson write", {code:error.code});
      return fail(failure.status,failure.code,failure.error);
    }
    const receipt = sharedLessonReceiptSchema.safeParse(data);
    if (!receipt.success || receipt.data.action !== body.acao ||
       (body.acao !== "join" && receipt.data.group_id !== body.grupo_id))
      return fail(502,"SHARED_LESSON_UNCONFIRMED","Não foi possível verificar o resultado. Reabra os quadros antes de repetir.");
    return NextResponse.json({ok:true,data:receipt.data},{headers});
  } catch {
    return fail(500,"SHARED_LESSON_WRITE_ERROR","Não foi possível confirmar a alteração da aula conjunta.");
  }
}
