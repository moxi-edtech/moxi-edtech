import { attendanceConflictMessage } from "./attendance-conflicts";
import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import type { Database } from "~types/supabase";

const uid = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Status = z.enum(["presente", "falta", "atraso"]);
const Resolver = z.union([z.object({ groupId: uid, day: Day, occurrenceNo: z.number().int().positive().max(1000) }).strict(), z.object({occurrenceId:uid}).strict(), z.object({recoverDay:Day}).strict()]);
const Writer = z.object({
  occurrenceId: uid,
  mutationId: z.string().min(1).max(100),
  partial: z.boolean().optional(),
  members: z.record(uid, z.object({
    baseVersion: z.string().regex(/^[a-f0-9]{64}$/),
    presencas: z.array(z.object({ alunoId: uid, status: Status }).strict()).max(1000),
  }).strict()),
}).strict().refine(v => Object.keys(v.members).length >= (v.partial ? 1 : 2) && Object.keys(v.members).length <= 40 &&
  Object.values(v.members).some(member => member.presencas.length > 0));

const Member = z.object({ turmaId: uid, turmaDisciplinaId: uid });
const Capture = z.object({
  ok: z.literal(true), occurrenceId: uid, day: Day, subjectId: uid,
  startsAt: z.string(), endsAt: z.string(), members: z.array(Member).min(2),
});
const Snapshot = z.object({
  turmaNome: z.string().min(1),
  cursoNome: z.string().nullable(),
  students: z.array(z.object({ alunoId: uid, matriculaId: uid, nome: z.string().min(1) })),
  base_version: z.string().regex(/^[a-f0-9]{64}$/),
  closed: z.boolean(),
  marks: z.record(uid, Status),
});
const RecoveryList = z.object({ok:z.literal(true),occurrences:z.array(z.object({occurrenceId:uid,day:Day,subjectId:uid,
  startsAt:z.string(),endsAt:z.string(),members:z.array(z.object({turmaId:uid,turmaNome:z.string().min(1)})).min(2)}))});
const Snapshots = z.object({ok:z.literal(true),members:z.record(uid,Snapshot)});

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{
  data: unknown; error: { message: string; code?: string } | null;
}>;

function reply(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
function failure(error: {message:string; code?:string}) {
  switch (error.message) {
    case "SHARED_ATTENDANCE_OPEN_SET_CHANGED":
      return reply({ok:false,error:"Mudou a lista de turmas abertas. Reabra a chamada para confirmar onde ainda pode marcar presenças."},409);
    case "SHARED_ATTENDANCE_NOT_CAPTURED":
      return reply({ok:false,error:"Esta chamada não foi guardada anteriormente e não pode ser recuperada pelo horário actual."},404);
    case "SHARED_ATTENDANCE_EXISTING_SLOT":
      return reply({ ok:false, error:"Já há uma chamada neste horário. Consulte o registo da turma antes de tentar guardar a chamada conjunta." }, 409);
    case "SHARED_ATTENDANCE_UNPROVABLE_SCHEDULE":
      return reply({ ok:false, error:"Não foi possível confirmar esta aula conjunta no horário publicado. Abra a aula a partir do horário oficial." }, 409);
    case "ATTENDANCE_PERIOD_CLOSED":
      return reply({ok:false,error:"O período de chamada está fechado numa das turmas. Nenhuma presença foi alterada."},409);
    case "ATTENDANCE_ROSTER_CHANGED":
    case "ATTENDANCE_VERSION_CONFLICT":
    case "ATTENDANCE_MUTATION_CONFLICT":
      return reply({ok:false,error:"Os dados da chamada mudaram. Abra a aula de novo para carregar a lista actual."},409);
  }
  const businessConflict = attendanceConflictMessage(error.message);
  if (businessConflict) return reply({ok:false,error:businessConflict},409);
  if (error.code === "42501") return reply({ ok:false, error:"Sem acesso à chamada de uma das turmas." },403);
  if (error.code === "22023") return reply({ ok:false, error:"A chamada não corresponde às turmas desta aula." },400);
  if (error.code === "23505" || error.code === "40001" || error.code === "PT409") return reply({ ok:false, error:"A chamada mudou. Abra a aula novamente; nenhuma presença foi alterada." },409);
  console.warn("[presencas conjuntas] RPC unavailable", { code:error.code });
  return reply({ ok:false,error:"Não foi possível aceder à chamada conjunta." },503);
}

export async function handleSharedAttendance(request: Request, action: "resolve" | "write") {
  try {
    const supabase = await supabaseServerTyped<Database>();
    const {data:{user}} = await supabase.auth.getUser();
    if (!user) return reply({ok:false,error:"Inicie sessão."},401);
    const json: unknown = await request.json().catch(() => null);
    // Incremental RPCs are intentionally not in generated types until the coordinated release.
    const rpc = supabase.rpc.bind(supabase) as unknown as Rpc;
    if (action === "resolve") {
      const parsed = Resolver.safeParse(json);
      if (!parsed.success) return reply({ok:false,error:"Aula inválida."},400);
      const x = parsed.data;
      if ("recoverDay" in x) {
        const history = await rpc("shared_attendance_recover_list_v1", {p_day:x.recoverDay});
        return history.error ? failure(history.error) : reply(RecoveryList.parse(history.data));
      }
      const captured = "occurrenceId" in x
        ? await rpc("shared_attendance_recover_v1", {p_occurrence:x.occurrenceId})
        : await rpc("shared_attendance_capture_v1", {p_group:x.groupId,p_day:x.day,p_number:x.occurrenceNo});
      if (captured.error) return failure(captured.error);
      const occurrence = Capture.parse(captured.data);
      const members = Object.fromEntries(occurrence.members.map(m => [m.turmaId,{mode:"snapshot"}]));
      const views = await rpc("shared_attendance_batch_v1", {p_occurrence:occurrence.occurrenceId,p_mutation:null,p_members:members});
      if (views.error) return failure(views.error);
      const result = Snapshots.parse(views.data);
      return reply({...occurrence,members:occurrence.members.map(member=>{
        const snapshot = result.members[member.turmaId];
        if (!snapshot) throw new Error("Missing member snapshot");
        return {...member,turmaNome:snapshot.turmaNome,cursoNome:snapshot.cursoNome,students:snapshot.students,baseVersion:snapshot.base_version,closed:snapshot.closed,marks:snapshot.marks};
      })});
    }
    const parsed = Writer.safeParse(json);
    if (!parsed.success) return reply({ok:false,error:"Preencha a chamada das turmas."},400);
    const x = parsed.data;
    const payload = Object.fromEntries(Object.entries(x.members).map(([turma,member])=>[turma,{
      mode:"write",base_version:member.baseVersion,
      presencas:member.presencas.map(p=>({aluno_id:p.alunoId,status:p.status})),
    }]));
    const result = await rpc("shared_attendance_batch_v1", {p_occurrence:x.occurrenceId,p_mutation:x.mutationId,p_members:payload,p_partial:x.partial===true});
    if (result.error) return failure(result.error);
    return reply(z.object({ok:z.literal(true),members:z.record(uid,z.unknown())}).parse(result.data));
  } catch {
    return reply({ok:false,error:"Não foi possível aceder à chamada conjunta."},503);
  }
}
