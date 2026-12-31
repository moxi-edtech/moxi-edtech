import { NextResponse } from "next/server";
import { sharedLessonAdoptionReceipt, sharedLessonAdoptionRequestSchema, verifiedAdoptionPreview, sharedLessonCancelSeparationReceipt, sharedLessonCancelSeparationSchema, sharedLessonReadMatchesOrigin, sharedLessonReadReceiptSchema, sharedLessonReadSchema, sharedLessonReceiptSchema, sharedLessonRpcArgs, sharedLessonWriteFailure, sharedLessonWriteSchema } from "@/lib/horarios/shared-lesson-write";
import { matchSharedLessonSeparationPreview, sharedLessonSeparationPreviewQuery } from "@/lib/horarios/shared-lesson-separation-preview";
import { jointDraftReceiptSchema, jointDraftRequestSchema, jointDraftRpc, jointDraftStateSchema } from "@/lib/horarios/shared-lesson-draft";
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
    if (params.get("acao") === "rascunho") {
      const turma = params.get("turma_id") ?? "", year = params.get("ano_letivo_id") ?? "";
      const isUuid = (value: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
      if (!isUuid(turma) || !isUuid(year)) return fail(400,"SHARED_LESSON_INVALID","Escolha a turma.");
      const {data,error}=await db.rpc("pedagogical_shared_lesson_draft_read_v1",{p_school:school,p_year:year,p_turma:turma});
      if (error) {
        const failure=sharedLessonWriteFailure(error.code,error.message);
        return fail(failure.status,failure.code,failure.status>=500?"Não foi possível consultar as turmas juntas.":failure.error);
      }
      const state=jointDraftStateSchema.safeParse(data);
      if (!state.success) return fail(502,"SHARED_LESSON_UNCONFIRMED","Não foi possível consultar as turmas juntas.");
      return NextResponse.json({ok:true,data:state.data},{headers});
    }
    if (params.get("acao") === "prever_separacao") {
      const parsed = sharedLessonSeparationPreviewQuery.safeParse({
        ano_letivo_id:params.get("ano_letivo_id"),grupo_id:params.get("grupo_id"),
        turma_a_separar_id:params.get("turma_a_separar_id"),data_efectiva:params.get("data_efectiva"),
      });
      if (!parsed.success) return fail(400,"SHARED_LESSON_INVALID","Escolha uma próxima aula para separar.");
      const body = parsed.data;
      const {data,error}=await db.rpc("pedagogical_shared_lesson_separation_preview_v1",{
        p_school:school,p_year:body.ano_letivo_id,p_group:body.grupo_id,
        p_leaving_turma:body.turma_a_separar_id,p_effective_from:body.data_efectiva,
      });
      if (error) {
        const failure=sharedLessonWriteFailure(error.code,error.message);
        return fail(failure.status,failure.code,failure.status>=500?"Não foi possível confirmar os tempos de destino.":failure.error);
      }
      const plan=matchSharedLessonSeparationPreview(data,body);
      if (!plan) return fail(502,"SHARED_LESSON_UNCONFIRMED","Não foi possível confirmar os tempos de destino.");
      return NextResponse.json({ok:true,data:plan},{headers});
    }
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
    // The authorized reader intentionally returns the origin's existing group
    // when the selected peer is a new member. It checks all current members.
    if (group && !sharedLessonReadMatchesOrigin(group,body))
      return fail(502,"SHARED_LESSON_UNCONFIRMED","Não foi possível confirmar o estado da aula conjunta.");
    // Read-only explicit legacy-link discovery; no hidden promotion or writes.
    let legacy: ReturnType<typeof verifiedAdoptionPreview> = null;
    if (!group && params.get("legacy") === "1") {
      const adoption=await db.rpc("pedagogical_shared_lesson_adopt_v1",{
        p_school:school,p_year:body.ano_letivo_id,p_primary:body.turma_origem_id,
        p_secondary:body.turma_par_id,p_subject:body.disciplina_id,p_confirmation:null,
      });
      if(adoption.error){
        const failure=sharedLessonWriteFailure(adoption.error.code,adoption.error.message);
        return fail(failure.status,failure.code,failure.error);
      }
      legacy=verifiedAdoptionPreview(adoption.data,school,body);
      if(!legacy)return fail(502,"SHARED_LESSON_UNCONFIRMED","Não foi possível verificar a ligação existente.");
    }
    return NextResponse.json({ok:true,data:{...receipt.data,legacy}},{headers});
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
    const input: unknown = await request.json().catch(() => null);
    if(input && typeof input==="object" && "acao" in input && input.acao==="adopt_legacy"){
      const parsed=sharedLessonAdoptionRequestSchema.safeParse(input);
      if(!parsed.success)return fail(400,"SHARED_LESSON_INVALID","Reveja a ligação existente.");
      const body=parsed.data;
      if(body.expected_school_id!==school || body.expected_actor_id!==auth.data.user.id)
        return fail(409,"SHARED_LESSON_CONTEXT_CHANGED","A escola ou a sessão mudou. Reabra o quadro.");
      const {data,error}=await db.rpc("pedagogical_shared_lesson_adopt_v1",{
        p_school:school,p_year:body.ano_letivo_id,p_primary:body.turma_origem_id,
        p_secondary:body.turma_par_id,p_subject:body.disciplina_id,p_confirmation:body.confirmation,
      });
      if(error){const failure=sharedLessonWriteFailure(error.code,error.message);return fail(failure.status,failure.code,failure.error);}
      const receipt=sharedLessonAdoptionReceipt(data);
      if(!receipt)return fail(409,"SHARED_LESSON_STALE","A ligação mudou. Reabra o quadro e reveja a proposta.");
      return NextResponse.json({ok:true,data:receipt},{headers});
    }

    if (input && typeof input === "object" && "acao" in input && input.acao === "cancel_separation") {
      const parsed = sharedLessonCancelSeparationSchema.safeParse(input);
      if (!parsed.success)
        return fail(400,"SHARED_LESSON_INVALID","Seleccione a separação que pretende cancelar.");
      const body = parsed.data;
      if (body.expected_school_id !== school || body.expected_actor_id !== auth.data.user.id)
        return fail(409,"SHARED_LESSON_CONTEXT_CHANGED","A escola ou a sessão mudou. Reabra o quadro.");
      const { data, error } = await db.rpc("pedagogical_shared_lesson_cancel_separation_v1", {
        p_school: school, p_year: body.ano_letivo_id, p_group: body.grupo_id, p_turma: body.turma_a_separar_id,
      });
      if (error) {
        const failure = sharedLessonWriteFailure(error.code,error.message);
        if (failure.status >= 500) console.error("shared lesson cancellation", {code:error.code});
        return fail(failure.status,failure.code,failure.error);
      }
      const receipt = sharedLessonCancelSeparationReceipt(data,body.grupo_id);
      if (!receipt)
        return fail(409,"SHARED_LESSON_UNCONFIRMED","Não foi possível confirmar o cancelamento. Reabra o quadro para verificar o estado.");
      return NextResponse.json({ok:true,data:receipt},{headers});
    }

    if (input && typeof input === "object" && "acao" in input && String(input.acao).startsWith("rascunho_")) {
      const parsed = jointDraftRequestSchema.safeParse(input);
      if (!parsed.success) return fail(400,"SHARED_LESSON_INVALID","Reveja as turmas e a sala.");
      const body = parsed.data;
      if (body.expected_school_id !== school || body.expected_actor_id !== auth.data.user.id)
        return fail(409,"SHARED_LESSON_CONTEXT_CHANGED","A escola ou a sessão mudou. Reabra o quadro.");
      // Todas as turmas ficam guardadas, ou nenhuma: uma só transacção.
      const call = jointDraftRpc(school,body);
      const { data, error } = await db.rpc(call.name,call.args);
      if (error) {
        const failure = sharedLessonWriteFailure(error.code,error.message);
        if (failure.status >= 500) console.error("shared lesson draft", {code:error.code});
        return fail(failure.status,failure.code,failure.code==="SHARED_LESSON_CONFLICT"
          ?(body.acao==="rascunho_publicar"?"Nada foi publicado. O professor ou a sala já está ocupado noutra turma a uma destas horas.":"Nada foi alterado. O horário de uma destas turmas não permite esta aula."):failure.error);
      }
      const receipt = jointDraftReceiptSchema.safeParse(data);
      if (!receipt.success) return fail(502,"SHARED_LESSON_UNCONFIRMED","Não foi possível confirmar. Reabra o quadro antes de repetir.");
      return NextResponse.json({ok:true,data:receipt.data},{headers});
    }

    const parsed = sharedLessonWriteSchema.safeParse(input);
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
