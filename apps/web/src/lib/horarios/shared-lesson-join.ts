import type { SharedLessonJoinPair } from "./shared-lesson-preview";
import type { SharedLessonReceipt } from "./shared-lesson-write";

export async function postSharedLesson(schoolId: string, body: Record<string, unknown>): Promise<SharedLessonReceipt> {
  const response = await fetch(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/aulas-partilhadas`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok || !result.data?.group_id)
    throw new Error(result?.error || "Não foi possível confirmar a alteração da aula conjunta.");
  return result.data;
}

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase("pt") === b.trim().toLocaleLowerCase("pt");
export const jointRoomChanged = (text: string, current?: string | null) => !!text.trim() && !sameName(text, current ?? "");

/** Sala escolhida pelo nome; só cria quando a escola ainda não a tem. */
export async function resolveJointRoom(args: {
  schoolId: string; rooms: readonly { id: string; nome: string }[]; text: string; current?: string | null;
  scope?: { turmaId: string; yearId: string };
}): Promise<string | undefined> {
  const name = args.text.trim();
  if (!jointRoomChanged(name, args.current)) return undefined;
  const known = args.rooms.find((room) => sameName(room.nome, name));
  if (known) return known.id;
  if (name.length < 2) throw new Error("Escreva o nome da sala.");
  const response = await fetch(`/api/escolas/${encodeURIComponent(args.schoolId)}/salas`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nome: name, tipo: "sala", ...(args.scope ? { turma_id: args.scope.turmaId, ano_letivo_id: args.scope.yearId } : {}) }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.ok !== true || typeof result.item?.id !== "string") throw new Error(result?.error || "Não foi possível confirmar a sala.");
  return result.item.id;
}

export type JoinableTurma = { id: string; revision: string; pairs: SharedLessonJoinPair[];
  /** Pode juntar-se antes de publicar; `fromSlotId` é o tempo que muda de hora. */
  draft?: { fromSlotId: string | null; from?: { day: number; start: string }; needed: boolean } };
export type JoinOutcome = { joined: string[]; failed?: { id: string; error: string }; roomError?: string };

/** O escritor canónico junta uma turma de cada vez. Pára na primeira recusa e
 * diz exactamente o que ficou feito; a sala é alterada no fim, para todas. */
export async function joinTurmas(args: {
  schoolId: string; actorId: string; yearId: string; subjectId: string; turmaId: string; revision: string;
  peers: readonly JoinableTurma[]; roomId?: string; post?: typeof postSharedLesson;
}): Promise<JoinOutcome> {
  const post = args.post ?? postSharedLesson;
  const text = (cause: unknown) => cause instanceof Error ? cause.message : "Não foi possível confirmar.";
  const base = { expected_school_id: args.schoolId, expected_actor_id: args.actorId, ano_letivo_id: args.yearId, disciplina_id: args.subjectId };
  const outcome: JoinOutcome = { joined: [] };
  let revision = args.revision;
  let receipt: SharedLessonReceipt | undefined;
  for (const peer of args.peers) {
    try {
      receipt = await post(args.schoolId, {
        ...base, acao: "join", turma_origem_id: args.turmaId, turma_par_id: peer.id, revisao_origem: revision, revisao_par: peer.revision,
        tempos: peer.pairs.map((pair) => ({
          primary_slot_id: pair.primarySlotId, secondary_slot_id: pair.secondarySlotId,
          ...(pair.secondaryFromSlotId ? { secondary_from_slot_id: pair.secondaryFromSlotId } : {}),
        })),
      });
    } catch (cause) { outcome.failed = { id: peer.id, error: text(cause) }; break; }
    outcome.joined.push(peer.id);
    revision = receipt.members.find((row) => row.turma_id === args.turmaId)?.revision ?? receipt.primary_revision;
  }
  if (!receipt || !args.roomId) return outcome;
  try {
    const revisions = Object.fromEntries(receipt.members.map((row) => [row.turma_id, row.revision]));
    const anchor = receipt.members.find((row) => row.anchor)?.turma_id;
    const other = receipt.members.find((row) => row.turma_id !== anchor)?.turma_id;
    if (!anchor || !other) throw new Error("Reabra a aula para escolher a sala.");
    await post(args.schoolId, {
      ...base, acao: "edit", grupo_id: receipt.group_id, turma_origem_id: anchor, turma_par_id: other,
      revisao_origem: revisions[anchor], revisao_par: revisions[other], sala_id: args.roomId, revisoes: revisions,
    });
  } catch (cause) { outcome.roomError = text(cause); }
  return outcome;
}
