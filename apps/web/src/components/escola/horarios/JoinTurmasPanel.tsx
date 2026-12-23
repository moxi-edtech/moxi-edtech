"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { JointRoomField } from "./JointRoomField";
import { joinTurmas, jointRoomChanged, resolveJointRoom } from "@/lib/horarios/shared-lesson-join";
import { jointPeerRoster, jointTurmaLabel, readJointPeers, type JointPeers, type JointRosterRow } from "@/lib/horarios/shared-lesson-peers";
import { postJointDraft, readJointDraft, type JointDraftState } from "@/lib/horarios/shared-lesson-draft";
import type { SharedLessonCell } from "@/lib/horarios/shared-lesson-cell";
import { sharedLessonTimeLabel } from "@/lib/horarios/shared-lesson-preview";

type Turma = NonNullable<Parameters<typeof jointTurmaLabel>[0]> & JointRosterRow;

/** Turmas do mesmo ano, de qualquer curso, que têm esta disciplina: escolher
 * uma ou mais, dizer a sala e juntar. */
export function JoinTurmasPanel({ schoolId, yearId, turmaId, cell, hasLocalChanges, scopedRoomCreation, draftJoin, onClose, onSaved }: {
  schoolId: string; yearId: string; turmaId: string; cell: SharedLessonCell; hasLocalChanges: boolean; scopedRoomCreation?: boolean;
  /** O quadro publica as turmas ligadas em conjunto: pode juntar antes de publicar. */
  draftJoin?: boolean;
  onClose: () => void; onSaved: () => Promise<void> | void;
}) {
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const writing = useRef(false);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [peers, setPeers] = useState<JointPeers | null>(null);
  const [draft, setDraft] = useState<JointDraftState | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState<string[]>([]);
  const [room, setRoom] = useState(cell.roomName ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const nameOf = (id: string) => names.get(id) ?? "outra turma";

  useEffect(() => { heading.current?.focus({ preventScroll: true }); heading.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  useEffect(() => {
    if (hasLocalChanges) return;
    const controller = new AbortController();
    setPeers(null); setFailed(false); setChosen([]);
    void (async () => {
      const response = await fetch(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/overview`, { cache: "no-store", signal: controller.signal });
      const result = await response.json();
      if (!response.ok || !result.ok || result.year?.id !== yearId || !Array.isArray(result.items)) throw new Error();
      const rows = result.items.filter((row: Turma) => typeof row?.id === "string") as Turma[];
      // Juntar turmas já publicadas não depende desta leitura.
      let unread = false;
      const pending = draftJoin ? await readJointDraft({ schoolId, yearId, turmaId }, controller.signal).catch(() => { unread = true; return null; }) : null;
      const found = await readJointPeers({ schoolId, yearId, turmaId }, jointPeerRoster(rows, turmaId, true).map((row) => row.id),
        cell.subjectId, cell.slotId, cell.professorId, controller.signal, pending);
      if (controller.signal.aborted) return;
      if (unread && !found.originReady) throw new Error();
      setNames(new Map(rows.map((row) => [row.id, jointTurmaLabel(row)])));
      setDraft(pending);
      setPeers(found);
    })().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [schoolId, yearId, turmaId, cell.subjectId, cell.slotId, cell.professorId, hasLocalChanges, draftJoin, attempt]);

  const drafting = !!draft && peers?.originReady === false;
  // Já juntas e ainda por publicar: a sala muda sem escolher mais ninguém.
  const roomOnly = drafting && !!peers?.linked.length && !chosen.length && jointRoomChanged(room, cell.roomName);

  async function join() {
    const selected = peers?.ready.filter((peer) => chosen.includes(peer.id)) ?? [];
    if (writing.current || hasLocalChanges || !peers || (!selected.length && !roomOnly)) return;
    writing.current = true; setBusy(true); setError("");
    try {
      const roomId = await resolveJointRoom({ schoolId, rooms: peers.rooms, text: room, current: cell.roomName, scope: scopedRoomCreation ? { turmaId, yearId } : undefined });
      if (draft && (!peers.originReady || selected.some((peer) => peer.draft?.needed))) {
        await postJointDraft(schoolId, { acao: "rascunho_juntar", expected_school_id: schoolId, expected_actor_id: peers.actorId, ano_letivo_id: yearId,
          turma_id: turmaId, disciplina_id: cell.subjectId, slot_id: cell.slotId, sala_id: roomId ?? cell.roomId ?? null,
          revisoes: { ...draft.revisoes, [turmaId]: peers.revision, ...Object.fromEntries(selected.map((peer) => [peer.id, peer.revision])) },
          turmas: selected.map((peer) => ({ turma_id: peer.id, from_slot_id: peer.draft?.fromSlotId ?? null })) });
        await Promise.resolve(onSaved()).catch(() => undefined);
        onClose();
        return;
      }
      const outcome = await joinTurmas({ schoolId, actorId: peers.actorId, yearId, subjectId: cell.subjectId, turmaId, revision: peers.revision, peers: selected, roomId });
      const problems = [
        outcome.failed ? `${outcome.joined.length ? `Já juntas: ${outcome.joined.map(nameOf).join(", ")}. ` : ""}${nameOf(outcome.failed.id)}: ${outcome.failed.error}` : "",
        outcome.roomError ? `A sala não mudou. ${outcome.roomError}` : "",
      ].filter(Boolean);
      // Mesmo numa recusa o servidor pode ter avançado: relê sempre.
      await Promise.resolve(onSaved()).catch(() => undefined);
      if (problems.length) { setError(problems.join(" ")); setAttempt((value) => value + 1); }
      else onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível juntar as turmas.");
    } finally { writing.current = false; setBusy(false); }
  }

  const blockedHere = hasLocalChanges || (peers?.originReady === false && !draft);
  const movedFrom = (peer: JointPeers["ready"][number]) => peer.pairs.length ? peer.pairs.filter((pair) => pair.secondaryFrom)
    .map((pair) => ({ key: pair.primarySlotId, from: pair.secondaryFrom!, day: pair.day, start: pair.start }))
    : peer.draft?.from ? [{ key: peer.id, from: peer.draft.from, day: cell.day, start: cell.start }] : [];
  return <section aria-labelledby={titleId} aria-busy={busy} className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-5 text-sm"
    onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <h3 id={titleId} ref={heading} tabIndex={-1} className="font-semibold">Juntar com outra turma</h3>
      <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={busy} onClick={onClose}>Fechar</Button>
    </div>
    <p className="font-medium">{cell.subjectName} · {sharedLessonTimeLabel(cell.day, cell.start, cell.end)}</p>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {blockedHere ? <p role="status">Publique primeiro o horário desta turma.</p>
      : failed ? <div className="flex flex-wrap items-center gap-2"><p role="alert" className="text-destructive">Não foi possível carregar as turmas.</p>
        <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => setAttempt((value) => value + 1)}>Tentar novamente</Button></div>
      : !peers ? <p role="status" className="text-muted-foreground">A procurar turmas com {cell.subjectName}…</p>
      : <>
        {peers.linked.length > 0 && <p className="text-muted-foreground">Já juntas: {peers.linked.map(nameOf).join(", ")}</p>}
        {!peers.ready.length && !peers.blocked.length && <p>Nenhuma turma do mesmo ano tem {cell.subjectName}.</p>}
        {peers.ready.length > 0 && <div role="group" aria-label={`Turmas com ${cell.subjectName}`} className="space-y-2">
          {peers.ready.map((peer) => <label key={peer.id} className={"flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 " + (chosen.includes(peer.id) ? "border-klasse-green bg-klasse-green/5" : "border-border")}>
            <input type="checkbox" className="size-4 shrink-0 accent-klasse-green" checked={chosen.includes(peer.id)} disabled={busy}
              onChange={(event) => setChosen((list) => event.target.checked ? [...list, peer.id] : list.filter((id) => id !== peer.id))} />
            <span className="min-w-0 break-words font-medium">{nameOf(peer.id)}
              {movedFrom(peer).map((move) => <span key={move.key} className="block font-normal text-muted-foreground">
                {sharedLessonTimeLabel(move.from.day, move.from.start)} → {sharedLessonTimeLabel(move.day, move.start)}</span>)}</span>
          </label>)}
        </div>}
        {peers.blocked.length > 0 && <ul data-joint-blocked-peers className="space-y-2 px-3 text-muted-foreground">
          {peers.blocked.map((peer) => <li key={peer.id} className="flex flex-wrap justify-between gap-2"><span>{nameOf(peer.id)}</span><span>{peer.reason}</span></li>)}</ul>}
        {(peers.ready.length > 0 || (drafting && peers.linked.length > 0)) && <>
          <JointRoomField value={room} rooms={peers.rooms} disabled={busy} onChange={setRoom} />
          <Button type="button" tone="gold" className="min-h-11" disabled={busy || (!chosen.length && !roomOnly)} onClick={() => void join()}>
            {busy ? (roomOnly ? "A guardar…" : "A juntar…") : roomOnly ? "Mudar sala" : chosen.length > 1 ? `Juntar ${chosen.length} turmas` : "Juntar"}</Button>
        </>}
      </>}
  </section>;
}
