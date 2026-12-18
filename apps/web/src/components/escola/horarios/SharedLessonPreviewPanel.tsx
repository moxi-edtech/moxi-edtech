"use client";

import React, { useEffect, useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import {
  nextSharedLessonOccurrence, readSharedLessonPreview,
  sharedLessonPrerequisiteMessages, sharedLessonTimeLabel,
} from "@/lib/horarios/shared-lesson-preview";
import type { SharedLessonGroup } from "@/lib/horarios/shared-lesson-write";
import { formatHorarioTurmaNome } from "@/utils/formatters";

type Turma = NonNullable<Parameters<typeof formatHorarioTurmaNome>[0]> & { id: string };
const teacherHint = {
  same: "O mesmo professor já está atribuído às duas turmas.",
  different: "As turmas têm professores diferentes nesta disciplina.",
  unassigned: "Falta confirmar o professor das duas turmas.",
};
type Preview = Awaited<ReturnType<typeof readSharedLessonPreview>>;
type Subject = Preview["subjects"][number];
type Pending = "join" | "separate" | "edit" | null;

const selectClass = "min-h-11 w-full min-w-0 rounded-lg border border-border bg-background p-2 font-normal";
const formatMoment = (value: string | Date) => new Intl.DateTimeFormat("pt-AO", {
  day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
}).format(typeof value === "string" ? new Date(value) : value);
const toLocalInput = (date: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const windowKey = (w: { day: number; start: string; end: string }) => `${w.day}:${w.start}:${w.end}`;

export function SharedLessonPreviewPanel({ schoolId, yearId, turmaId, onClose }: {
  schoolId: string; yearId: string; turmaId: string; onClose: () => void;
}) {
  const titleId = useId();
  const [allTurmas, setAllTurmas] = useState<Turma[] | null>(null);
  const [peer, setPeer] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [previewRevision, setPreviewRevision] = useState(0);
  const [group, setGroup] = useState<SharedLessonGroup | null>(null);
  const [groupState, setGroupState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [groupRevision, setGroupRevision] = useState(0);
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [leavingId, setLeavingId] = useState("");
  const [separateAt, setSeparateAt] = useState("");
  const [editRoom, setEditRoom] = useState("");
  const [editWindows, setEditWindows] = useState<Record<string, string>>({});

  const roster = useMemo(() => (allTurmas ?? [])
    .filter(row => row.id !== turmaId)
    .sort((a, b) => formatHorarioTurmaNome(a).localeCompare(formatHorarioTurmaNome(b), "pt")),
  [allTurmas, turmaId]);
  const nameOf = (id: string) => {
    const row = allTurmas?.find(item => item.id === id);
    return row ? formatHorarioTurmaNome(row) : id === turmaId ? "esta turma" : "outra turma";
  };

  useEffect(() => {
    const controller = new AbortController();
    setAllTurmas(null); setPreview(null); setPeer(""); setError(""); setLoading(true);
    void fetch(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/overview`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok || !result.ok || result.year?.id !== yearId || !Array.isArray(result.items))
          throw new Error("Não foi possível consultar as turmas deste ano lectivo.");
        if (!controller.signal.aborted)
          setAllTurmas(result.items.filter((row: Turma) => typeof row?.id === "string"));
      })
      .catch(() => { if (!controller.signal.aborted) setError("Não foi possível carregar as turmas deste ano lectivo."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [schoolId, yearId, turmaId, revision]);

  useEffect(() => {
    if (!peer) return;
    const controller = new AbortController();
    setError(""); setLoading(true);
    void readSharedLessonPreview({ schoolId, yearId, turmaIds: [turmaId, peer] }, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setPreview(result);
        setSubjectId(current => result.subjects.some(row => row.subjectId === current)
          ? current
          : result.subjects.length === 1 ? result.subjects[0].subjectId : "");
      })
      .catch(() => { if (!controller.signal.aborted) setError("Não foi possível comparar estas turmas. Confirme se ambas têm currículo publicado e acesso ao horário."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [schoolId, yearId, turmaId, peer, previewRevision]);

  const subject: Subject | undefined = preview?.subjects.find(row => row.subjectId === subjectId);

  useEffect(() => {
    setPending(null); setActionError("");
    if (!peer || !subjectId) { setGroup(null); setGroupState("idle"); return; }
    const controller = new AbortController();
    setGroupState("loading");
    const query = new URLSearchParams({
      ano_letivo_id: yearId, turma_origem_id: turmaId, turma_par_id: peer, disciplina_id: subjectId,
    });
    void fetch(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/aulas-partilhadas?${query}`,
      { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.ok) throw new Error(result?.error ?? "");
        if (!controller.signal.aborted) { setGroup(result.data?.group ?? null); setGroupState("ready"); }
      })
      .catch(() => { if (!controller.signal.aborted) { setGroup(null); setGroupState("error"); } });
    return () => controller.abort();
  }, [schoolId, yearId, turmaId, peer, subjectId, groupRevision]);

  const members = useMemo(() => {
    if (!group) return [];
    if (group.members.length) return group.members;
    return [group.primary_turma_id, group.secondary_turma_id].map(id => ({
      turma_id: id, revision: "", official_id: "", anchor: id === group.primary_turma_id, left_at: null,
    }));
  }, [group]);
  const anchorId = members.find(member => member.anchor)?.turma_id ?? group?.primary_turma_id ?? turmaId;
  const revisionOf = (id: string) =>
    members.find(member => member.turma_id === id)?.revision ||
    preview?.classRevisions.find(row => row.turmaId === id)?.revision || "";

  // Default separation moment: the next joint lesson, shown before confirming.
  useEffect(() => {
    if (!group || !subject) return;
    setLeavingId(current => members.some(member => member.turma_id === current)
      ? current
      : members.find(member => member.turma_id === peer)?.turma_id
        ?? members.find(member => !member.anchor)?.turma_id ?? peer);
    setEditRoom(group.room_id ?? "");
    setEditWindows({});
    const next = nextSharedLessonOccurrence(subject.placements);
    setSeparateAt(next ? toLocalInput(next) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group?.group_id, subjectId]);

  const base = preview && subject ? {
    expected_school_id: schoolId, expected_actor_id: preview.actorId,
    ano_letivo_id: yearId, disciplina_id: subject.subjectId,
  } : null;

  async function write(body: Record<string, unknown>, success: string) {
    setBusy(true); setActionError(""); setNotice("");
    try {
      const response = await fetch(
        `/api/escolas/${encodeURIComponent(schoolId)}/horarios/aulas-partilhadas`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok || !result.data?.group_id)
        throw new Error(result?.error || "Não foi possível confirmar a alteração da aula conjunta.");
      setNotice(success);
      setPending(null);
      setPreviewRevision(v => v + 1);
      setGroupRevision(v => v + 1);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Não foi possível confirmar a alteração da aula conjunta.");
    } finally { setBusy(false); }
  }

  const join = () => {
    if (!base || !preview || !subject) return;
    void write({
      ...base, acao: "join", turma_origem_id: turmaId, turma_par_id: peer,
      revisao_origem: revisionOf(turmaId), revisao_par: revisionOf(peer),
      tempos: subject.joinPairs.map(pair => ({
        primary_slot_id: pair.primarySlotId, secondary_slot_id: pair.secondarySlotId,
        ...(pair.secondaryFromSlotId ? { secondary_from_slot_id: pair.secondaryFromSlotId } : {}),
      })),
    }, `Aula conjunta criada: ${nameOf(turmaId)} e ${nameOf(peer)} passam a ter ${subject.name} em conjunto.`);
  };

  const separate = () => {
    if (!base || !group || !subject || !leavingId) return;
    const origem = leavingId === anchorId
      ? members.find(member => member.turma_id !== leavingId)?.turma_id ?? turmaId
      : anchorId;
    void write({
      ...base, acao: "separate", grupo_id: group.group_id,
      turma_origem_id: origem, turma_par_id: leavingId,
      revisao_origem: revisionOf(origem), revisao_par: revisionOf(leavingId),
      tempos: [],
      ...(separateAt ? { data_efectiva: new Date(separateAt).toISOString() } : {}),
    }, separateAt && new Date(separateAt).getTime() > Date.now()
      ? `Separação marcada: a turma ${nameOf(leavingId)} deixa a aula conjunta a partir de ${formatMoment(separateAt)}.`
      : `A turma ${nameOf(leavingId)} deixou a aula conjunta de ${subject.name}.`);
  };

  // Weekly occurrences of the joint lesson, by the anchor class's times.
  const occurrences = useMemo(() => {
    if (!group) return [];
    const byOccurrence = new Map<number, string>();
    for (const slot of group.slots) {
      if ("occurrence_no" in slot) {
        if (slot.turma_id === anchorId) byOccurrence.set(slot.occurrence_no, slot.slot_id);
      } else byOccurrence.set(byOccurrence.size + 1, slot.primary_slot_id);
    }
    return [...byOccurrence.entries()].sort((a, b) => a[0] - b[0])
      .map(([occurrence, anchorSlotId]) => ({ occurrence, anchorSlotId }));
  }, [group, anchorId]);
  const anchorIndex = anchorId === turmaId ? 0 : anchorId === peer ? 1 : -1;
  const slotLabel = (slotId: string) => {
    const placed = subject?.placements.find(row => row.slotId === slotId);
    if (placed) return sharedLessonTimeLabel(placed.day, placed.start, placed.end);
    const window = subject?.windows.find(row => row.classes.some(item => item.slotId === slotId));
    return window ? sharedLessonTimeLabel(window.day, window.start, window.end) : "tempo actual";
  };
  const editTempos = subject && anchorIndex >= 0 ? occurrences.flatMap(({ anchorSlotId }) => {
    const chosen = editWindows[anchorSlotId];
    if (!chosen) return [];
    const window = subject.windows.find(row => windowKey(row) === chosen);
    const newSlotId = window?.classes[anchorIndex].slotId;
    return newSlotId && newSlotId !== anchorSlotId
      ? [{ primary_slot_id: anchorSlotId, secondary_slot_id: newSlotId }] : [];
  }) : [];
  const roomChanged = !!group && !!editRoom && editRoom !== (group.room_id ?? "");
  const edit = () => {
    if (!base || !group || !subject) return;
    const par = peer !== anchorId && members.some(member => member.turma_id === peer)
      ? peer : members.find(member => member.turma_id !== anchorId)?.turma_id ?? peer;
    void write({
      ...base, acao: "edit", grupo_id: group.group_id,
      turma_origem_id: anchorId, turma_par_id: par,
      revisao_origem: revisionOf(anchorId), revisao_par: revisionOf(par),
      ...(editRoom ? { sala_id: editRoom } : {}),
      ...(editTempos.length ? { tempos: editTempos } : {}),
      revisoes: Object.fromEntries(members.map(member => [member.turma_id, revisionOf(member.turma_id)])),
    }, `Aula conjunta de ${subject.name} actualizada.`);
  };

  const prerequisiteMessages = subject
    ? sharedLessonPrerequisiteMessages(subject.prerequisites, nameOf, subject.name) : [];
  const confirmButtons = (label: string, onConfirm: () => void) => (
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" className="min-h-11" disabled={busy} onClick={onConfirm}>
        {busy ? "A gravar…" : label}
      </Button>
      <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={busy}
        onClick={() => setPending(null)}>Voltar</Button>
    </div>
  );

  return (
    <section aria-labelledby={titleId} className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 text-sm">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id={titleId} className="font-semibold">Planear aula conjunta</h3>
        <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={onClose}>Fechar prévia</Button>
      </div>
      <p className="text-muted-foreground">Junte turmas na mesma aula, separe uma turma ou altere a sala e os tempos da aula conjunta.</p>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        {roster.length > 0 && <label className="grid min-w-0 gap-1 font-medium">Outra turma
          <select className={selectClass} value={peer}
            onChange={event => { setPreview(null); setSubjectId(""); setNotice(""); setError(""); setLoading(false); setPeer(event.target.value); }}>
            <option value="">Seleccione a turma</option>
            {roster.map(row => <option key={row.id} value={row.id}>{formatHorarioTurmaNome(row)}</option>)}
          </select>
        </label>}
        {preview && preview.subjects.length > 0 && <label className="grid min-w-0 gap-1 font-medium">Disciplina em comum
          <select className={selectClass} value={subjectId}
            onChange={event => { setNotice(""); setSubjectId(event.target.value); }}>
            <option value="">Seleccione a disciplina</option>
            {preview.subjects.map(row => <option key={row.subjectId} value={row.subjectId}>{row.name}</option>)}
          </select>
        </label>}
      </div>
      {loading && <p role="status" className="text-muted-foreground">{peer ? "A comparar as duas turmas…" : "A carregar turmas…"}</p>}
      {error && <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="text-destructive">{error}</p>
        <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => peer ? setPreviewRevision(v => v + 1) : setRevision(v => v + 1)}>Tentar novamente</Button>
      </div>}
      {!loading && allTurmas && roster.length === 0 && <p>Não há outra turma activa para comparar.</p>}
      {preview && preview.subjects.length === 0 && <p>Nenhuma disciplina em comum nos currículos publicados destas turmas.</p>}
      {notice && <p role="status" className="font-medium">{notice}</p>}
      {actionError && <p role="alert" className="text-destructive">{actionError}</p>}
      {subject && <div className="space-y-3 border-t border-border pt-2">
        <p className="text-muted-foreground">{teacherHint[subject.teacherState]}</p>
        {subject.windows.length ? <>
          <ul className="max-h-44 space-y-1 overflow-y-auto">
            {subject.windows.map(window => <li className="flex flex-wrap items-baseline justify-between gap-x-2" key={windowKey(window)}>
              <span>{sharedLessonTimeLabel(window.day, window.start, window.end)}</span>
              <span className={window.blocked ? "font-medium text-destructive" : "text-muted-foreground"}>
                {window.blocked ? "Ocupado numa das turmas" : "Mesmo tempo nos dois quadros"}
              </span>
            </li>)}
          </ul>
        </> : <p>Os dois quadros não têm tempos coincidentes para esta disciplina.</p>}

        {groupState === "loading" && <p role="status" className="text-muted-foreground">A verificar se já existe aula conjunta…</p>}
        {groupState === "error" && <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-destructive">Não foi possível verificar se já existe aula conjunta destas turmas.</p>
          <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => setGroupRevision(v => v + 1)}>Tentar novamente</Button>
        </div>}

        {groupState === "ready" && !group && <>
          {prerequisiteMessages.length > 0 && <ul className="space-y-1">
            {prerequisiteMessages.map(message => <li key={message} className="font-medium">{message}</li>)}
          </ul>}
          {subject.canJoin ? <>
            <ul className="space-y-1">
              {subject.joinPairs.map(pair => <li key={pair.primarySlotId}>
                {sharedLessonTimeLabel(pair.day, pair.start, pair.end)}
                {pair.secondaryFrom
                  ? ` — a turma ${nameOf(peer)} passa de ${sharedLessonTimeLabel(pair.secondaryFrom.day, pair.secondaryFrom.start, pair.secondaryFrom.end)} para este tempo.`
                  : ` — as duas turmas já têm ${subject.name} neste tempo.`}
              </li>)}
            </ul>
            {pending === "join" ? <div className="space-y-2 rounded-lg border border-border p-3">
              <p className="font-medium">Juntar {nameOf(turmaId)} e {nameOf(peer)} em {subject.name}?</p>
              <p className="text-muted-foreground">
                As duas turmas passam a ter a mesma aula nos {subject.joinPairs.length === 1 ? "tempo indicado" : `${subject.joinPairs.length} tempos indicados`},
                com o mesmo professor e a mesma sala. Os restantes tempos dos horários não mudam.
              </p>
              {confirmButtons("Confirmar junção", join)}
            </div> : <Button type="button" size="sm" className="min-h-11" disabled={busy}
              onClick={() => setPending("join")}>Juntar turmas</Button>}
          </> : prerequisiteMessages.length === 0 && <p>
            Não foi possível emparelhar os tempos de {subject.name}: a turma {nameOf(peer)} precisa de ter
            a disciplina num tempo coincidente, ou um tempo coincidente livre para onde ela possa passar.
          </p>}
        </>}

        {groupState === "ready" && group && <div className="space-y-3">
          <div className="space-y-1">
            <p className="font-medium">Aula conjunta activa de {subject.name}</p>
            <p className="text-muted-foreground">Turmas juntas: {members.map(member => nameOf(member.turma_id)).join(", ")}.</p>
            {members.filter(member => member.left_at).map(member => (
              <p key={member.turma_id} className="font-medium">
                A turma {nameOf(member.turma_id)} deixa a aula conjunta a partir de {formatMoment(member.left_at!)}.
              </p>
            ))}
            {group.separation_pending && !members.some(member => member.left_at) &&
              <p className="font-medium">Há uma separação marcada para esta aula conjunta.</p>}
          </div>

          {!members.some(member => member.turma_id === peer) &&
            members.some(member => member.turma_id === turmaId) && <div className="space-y-2 border-t border-border pt-3">
            <p className="font-medium">Juntar a turma {nameOf(peer)} a esta aula conjunta</p>
            {prerequisiteMessages.length > 0 && <ul className="space-y-1">
              {prerequisiteMessages.map(message => <li key={message} className="font-medium">{message}</li>)}
            </ul>}
            {subject.canJoin ? pending === "join" ? <div className="space-y-2 rounded-lg border border-border p-3">
              <p className="font-medium">Juntar {nameOf(peer)} às turmas {members.map(member => nameOf(member.turma_id)).join(", ")} em {subject.name}?</p>
              <p className="text-muted-foreground">
                A turma {nameOf(peer)} passa a ter a mesma aula, com o mesmo professor e a mesma sala,
                nos {subject.joinPairs.length === 1 ? "tempo indicado acima" : `${subject.joinPairs.length} tempos indicados acima`}.
              </p>
              {confirmButtons("Confirmar junção", join)}
            </div> : <Button type="button" size="sm" className="min-h-11" disabled={busy}
              onClick={() => setPending("join")}>Juntar turma à aula conjunta</Button>
            : prerequisiteMessages.length === 0 && <p>
              Não foi possível emparelhar os tempos de {subject.name} da turma {nameOf(peer)} com os desta aula conjunta.
            </p>}
          </div>}

          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1 font-medium">Turma a separar
              <select className={selectClass} value={leavingId} onChange={event => setLeavingId(event.target.value)}>
                {members.map(member => <option key={member.turma_id} value={member.turma_id}>{nameOf(member.turma_id)}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 font-medium">Separar a partir de
              <input type="datetime-local" className={selectClass} value={separateAt}
                onChange={event => setSeparateAt(event.target.value)} />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">Por omissão, a separação começa na próxima aula conjunta. Pode escolher outra data e hora.</p>
          {pending === "separate" ? <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="font-medium">Separar a turma {nameOf(leavingId)}?</p>
            <p className="text-muted-foreground">
              A turma {nameOf(leavingId)} deixa a aula conjunta de {subject.name}
              {separateAt ? ` a partir de ${formatMoment(separateAt)}` : " a partir da próxima aula"}.
              Os tempos de {subject.name} dessa turma passam para tempos livres do mesmo turno, escolhidos automaticamente.
              {members.length > 2
                ? " As restantes turmas continuam juntas."
                : " A aula conjunta termina e cada turma fica com o seu horário."}
              {" "}As aulas já realizadas não mudam.
            </p>
            {confirmButtons("Confirmar separação", separate)}
          </div> : <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={busy || !leavingId}
            onClick={() => setPending("separate")}>Separar turma</Button>}

          <div className="space-y-2 border-t border-border pt-3">
            <p className="font-medium">Editar aula conjunta</p>
            <label className="grid min-w-0 gap-1 font-medium">Sala
              <select className={selectClass} value={editRoom} onChange={event => setEditRoom(event.target.value)}>
                <option value="">Seleccione a sala</option>
                {group.room_id && !preview?.roomOptions.some(room => room.id === group.room_id) &&
                  <option value={group.room_id}>Sala actual</option>}
                {preview?.roomOptions.map(room => <option key={room.id} value={room.id}>{room.nome}</option>)}
              </select>
            </label>
            {anchorIndex >= 0 && occurrences.map(({ anchorSlotId }) => (
              <label key={anchorSlotId} className="grid min-w-0 gap-1 font-medium">
                Tempo de {slotLabel(anchorSlotId)}
                <select className={selectClass} value={editWindows[anchorSlotId] ?? ""}
                  onChange={event => setEditWindows(current => ({ ...current, [anchorSlotId]: event.target.value }))}>
                  <option value="">Manter este tempo</option>
                  {subject.windows.filter(window => !window.blocked &&
                    window.classes[anchorIndex].slotId !== anchorSlotId).map(window => (
                    <option key={windowKey(window)} value={windowKey(window)}>
                      Passar para {sharedLessonTimeLabel(window.day, window.start, window.end)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {anchorIndex < 0 && <p className="text-muted-foreground">
              Os tempos desta aula conjunta são definidos pela turma {nameOf(anchorId)}; abra o horário dessa turma para os alterar.
            </p>}
            {pending === "edit" ? <div className="space-y-2 rounded-lg border border-border p-3">
              <p className="font-medium">Alterar a aula conjunta de {subject.name}?</p>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                {roomChanged && editRoom && <li>
                  A sala passa a ser {preview?.roomOptions.find(room => room.id === editRoom)?.nome ?? "a sala escolhida"} para todas as turmas juntas.
                </li>}
                {editTempos.map(tempo => <li key={tempo.primary_slot_id}>
                  O tempo de {slotLabel(tempo.primary_slot_id)} passa para {slotLabel(tempo.secondary_slot_id)} em todas as turmas juntas.
                </li>)}
              </ul>
              {confirmButtons("Confirmar edição", edit)}
            </div> : <Button type="button" size="sm" variant="outline" className="min-h-11"
              disabled={busy || (!roomChanged && editTempos.length === 0) || members.some(member => !revisionOf(member.turma_id))}
              onClick={() => setPending("edit")}>Editar aula conjunta</Button>}
          </div>
        </div>}
      </div>}
    </section>
  );
}
