"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import {
  buildSharedLessonJoinPairs, nextSharedLessonSeparationCutovers, readSharedLessonPreview,
  sharedLessonPrerequisiteMessages, sharedLessonTimeLabel,
} from "@/lib/horarios/shared-lesson-preview";
import { sharedLessonCellJoinPairs, sharedLessonGroupSlots, type SharedLessonCell } from "@/lib/horarios/shared-lesson-cell";
import { readSharedLessonSeparationPreview, type SharedLessonSeparationPlan } from "@/lib/horarios/shared-lesson-separation-preview";
import type { SharedLessonGroup, SharedLessonAdoptionPreview } from "@/lib/horarios/shared-lesson-write";
import { jointPeerRoster, readCompatibleJointPeers, jointTurmaLabel, type JointRosterRow } from "@/lib/horarios/shared-lesson-peers";
import { formatHorarioTurmaNome } from "@/utils/formatters";

type Turma = NonNullable<Parameters<typeof formatHorarioTurmaNome>[0]> & JointRosterRow;
const teacherHint = {
  same: "O mesmo professor já está atribuído às duas turmas.",
  different: "As turmas têm professores diferentes nesta disciplina.",
  unassigned: "Falta confirmar o professor das duas turmas.",
};
type Preview = Awaited<ReturnType<typeof readSharedLessonPreview>>;
type Subject = Preview["subjects"][number];
type Pending = "join" | "separate" | "edit" | "legacy" | "adopt" | "cancel" | null;

const selectClass = "min-h-11 w-full min-w-0 rounded-lg border border-border bg-background p-2 font-normal";
const formatMoment = (value: string | Date) => new Intl.DateTimeFormat("pt-AO", {
  day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Luanda",
}).format(typeof value === "string" ? new Date(value) : value);
const windowKey = (w: { day: number; start: string; end: string }) => `${w.day}:${w.start}:${w.end}`;

export function SharedLessonPreviewPanel({ schoolId, yearId, turmaId, cell, hasLocalChanges, onClose, onSaved, onLegacyUnlink }: {
  schoolId: string; yearId: string; turmaId: string; cell: SharedLessonCell; hasLocalChanges: boolean; onClose: () => void;
  onSaved: () => Promise<void> | void;
  onLegacyUnlink?: () => boolean;
}) {
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const writing = useRef(false);
  useEffect(() => { heading.current?.focus({preventScroll:true}); heading.current?.scrollIntoView?.({block:"nearest"}); }, []);
  const [allTurmas, setAllTurmas] = useState<Turma[] | null>(null);
  const [peer, setPeer] = useState(cell.mode === "separate" ? cell.initialPeerId ?? "" : "");
  const subjectId = cell.subjectId;
  const [eligibleIds,setEligibleIds]=useState<string[]>([]);
  const [checkingPeers,setCheckingPeers]=useState(cell.mode==="join"&&!hasLocalChanges);
  const [peerError,setPeerError]=useState("");
  const [peerRetry,setPeerRetry]=useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [previewRevision, setPreviewRevision] = useState(0);
  const [group, setGroup] = useState<SharedLessonGroup | null>(null);
  const [legacy, setLegacy] = useState<SharedLessonAdoptionPreview | null>(null);
  const [groupState, setGroupState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [groupRevision, setGroupRevision] = useState(0);
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const leavingId = turmaId;
  const [separateAt, setSeparateAt] = useState("");
  const [separationOptions, setSeparationOptions] = useState<Date[]>([]);
  const [separationPlan, setSeparationPlan] = useState<SharedLessonSeparationPlan | null>(null);
  const [separationError, setSeparationError] = useState("");
  const [separationRetry, setSeparationRetry] = useState(0);
  const [editRoom, setEditRoom] = useState("");
  const [editWindows, setEditWindows] = useState<Record<string, string>>({});

  const roster = useMemo(() => (allTurmas ?? [])
    .filter(row => row.id !== turmaId)
    .sort((a, b) => jointTurmaLabel(a).localeCompare(jointTurmaLabel(b), "pt")),
  [allTurmas, turmaId]);
  const candidateIds = new Set(cell.suggestedPeerIds ?? []);
  const compatible=roster.filter(row=>eligibleIds.includes(row.id)).sort((a,b)=>Number(candidateIds.has(b.id))-Number(candidateIds.has(a.id)));
  useEffect(()=>{
    setEligibleIds([]);setPeerError("");
    if(cell.mode!=="join"||hasLocalChanges){setCheckingPeers(false);return;}
    if(!allTurmas)return;
    const controller=new AbortController();
    const ids=jointPeerRoster(allTurmas,turmaId).map(t=>t.id);
    setCheckingPeers(true);
    void readCompatibleJointPeers({schoolId,yearId,turmaId},ids,subjectId,cell.slotId,cell.professorId,controller.signal)
      .then(ids=>{if(!controller.signal.aborted)setEligibleIds(ids);})
      .catch(()=>{if(!controller.signal.aborted)setPeerError("Não foi possível confirmar todas as turmas compatíveis.");})
      .finally(()=>{if(!controller.signal.aborted)setCheckingPeers(false);});
    return ()=>controller.abort();
  },[schoolId,yearId,turmaId,subjectId,cell.mode,cell.slotId,cell.professorId,allTurmas,hasLocalChanges,peerRetry]);
  const choosePeer = (id: string) => {
    if(peer===id)return;
    setPreview(null); setGroup(null); setPending(null); setNotice(""); setError(""); setLoading(false); setPeer(id);
  };
  const nameOf = (id: string) => {
    const row = allTurmas?.find(item => item.id === id);
    return row ? jointTurmaLabel(row) : id === turmaId ? "esta turma" : "outra turma";
  };

  useEffect(() => {
    const controller = new AbortController();
    setAllTurmas(null); setError(""); setLoading(true);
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
    setGroup(null); setLegacy(null); setGroupState("loading");
    const query = new URLSearchParams({
      ano_letivo_id: yearId, turma_origem_id: turmaId, turma_par_id: peer, disciplina_id: subjectId, legacy: "1",
    });
    void fetch(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/aulas-partilhadas?${query}`,
      { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.ok) throw new Error(result?.error ?? "");
        if (!controller.signal.aborted) { setGroup(result.data?.group ?? null); setLegacy(result.data?.legacy ?? null); setGroupState("ready"); }
      })
      .catch(() => { if (!controller.signal.aborted) { setGroup(null); setGroupState("error"); } });
    return () => controller.abort();
  }, [schoolId, yearId, turmaId, peer, subjectId, groupRevision]);

  const members = useMemo(() => {
    if (!group) return [];
    if (group.members.length) return group.members;
    return [group.primary_turma_id, group.secondary_turma_id].map(id => ({
      turma_id: id, revision: "", official_id: "", anchor: id === group.primary_turma_id, left_at: null, separation_error: null,
    }));
  }, [group]);
  const anchorId = members.find(member => member.anchor)?.turma_id ?? group?.primary_turma_id ?? turmaId;
  const groupSlots = useMemo(() => group ? sharedLessonGroupSlots(group, turmaId) : undefined, [group, turmaId]);
  const groupAtCell = groupSlots?.has(cell.slotId) ?? false;
  const joinPairs = subject ? sharedLessonCellJoinPairs(
    buildSharedLessonJoinPairs(subject.windows, subject.placements, peer, groupSlots ?? new Set([cell.slotId])),
    cell.slotId, groupSlots,
  ) : [];
  const canJoin = (legacy?.status !== "ready" && legacy?.status !== "blocked") && !hasLocalChanges && !!subject?.prerequisites.every(row => row.issues.length === 0) && joinPairs.length > 0 && !members.some(member => member.left_at);
  const cancelTargets = members.filter(member => member.left_at);
  const cancelTarget = cancelTargets.length === 1 ? cancelTargets[0] : undefined;
  const canCancel = !hasLocalChanges && groupAtCell && !!cancelTarget && !!preview;
  const canSeparate = !hasLocalChanges && groupAtCell && !group?.separation_pending && !members.some(member => member.left_at) &&
    !!preview?.classRevisions.every(row=>row.published&&!row.hasDraft);
  const roomName = group
    ? preview?.roomOptions.find(room=>room.id===group.room_id)?.nome
      ?? (group.room_id && group.room_id===cell.roomId ? cell.roomName : undefined)
    : cell.roomName;
  const professorName = !group || group.professor_id===cell.professorId ? cell.professorName : undefined;
  const revisionOf = (id: string) =>
    members.find(member => member.turma_id === id)?.revision ||
    preview?.classRevisions.find(row => row.turmaId === id)?.revision || "";

  const separationSchedule = JSON.stringify(subject?.placements
    .filter(row => row.turmaId === turmaId && groupSlots?.has(row.slotId))
    .map(({day,start}) => ({day,start}))
    .sort((a,b) => a.day - b.day || a.start.localeCompare(b.start)) ?? []);

  // Use a cutover before the next lesson, not the opening instant.
  useEffect(() => {
    if (!group || !subject || !groupSlots) return;
    setEditRoom(group.room_id ?? "");
    setEditWindows({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group?.group_id, subjectId, !!subject]);

  useEffect(() => {
    const times: {day: number; start: string}[] = JSON.parse(separationSchedule);
    const nextDates = nextSharedLessonSeparationCutovers(times);
    setSeparationOptions(nextDates);
    const values = nextDates.map(date => date.toISOString());
    setSeparateAt(current => values.includes(current) ? current : values[0] ?? "");
  }, [separationSchedule, group?.group_id]);

  useEffect(() => {
    setSeparationPlan(null);setSeparationError("");
    if(pending!=="separate"||!canSeparate||!group?.group_id||!separateAt||
       !separationOptions.some(date=>date.toISOString()===separateAt))return;
    const controller = new AbortController();
    void readSharedLessonSeparationPreview(schoolId,{
      ano_letivo_id:yearId,grupo_id:group.group_id,turma_a_separar_id:leavingId,data_efectiva:separateAt,
    },controller.signal).then(plan=>{
      if(!controller.signal.aborted)setSeparationPlan(plan);
    }).catch(cause=>{
      if(!controller.signal.aborted)setSeparationError(cause instanceof Error?cause.message:"Não foi possível confirmar os tempos de destino.");
    });
    return ()=>controller.abort();
  },[pending,canSeparate,group?.group_id,separateAt,separationOptions,separationRetry,schoolId,yearId,leavingId]);

  const base = preview && subject ? {
    expected_school_id: schoolId, expected_actor_id: preview.actorId,
    ano_letivo_id: yearId, disciplina_id: subject.subjectId,
  } : null;

  async function write(body: Record<string, unknown>, success: string) {
    if (writing.current || hasLocalChanges) return;
    writing.current = true;
    setBusy(true); setActionError(""); setNotice("");
    let confirmed = false;
    try {
      const response = await fetch(
        `/api/escolas/${encodeURIComponent(schoolId)}/horarios/aulas-partilhadas`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok || !result.data?.group_id ||
          (body.acao === "adopt_legacy" && result.data.action !== "adopt_legacy") ||
          (body.acao === "cancel_separation" &&
            (result.data.action !== "cancel_separation" || result.data.group_id !== body.grupo_id)))
        throw new Error(result?.error || "Não foi possível confirmar a alteração da aula conjunta.");
      confirmed = true;
      setNotice(success);
      setPending(null);
      setPreviewRevision(v => v + 1);
      setGroupRevision(v => v + 1);
      setPeerRetry(v => v + 1);
      await onSaved();
    } catch (cause) {
      if (!confirmed && body.acao === "adopt_legacy") { setGroupRevision(v=>v+1); }
      if (!confirmed && body.acao === "separate") {
        // The destination may have been occupied, or the request may already have committed.
        // Never retry the write; get a new plan and require another explicit confirmation.
        setSeparationPlan(null);
        setSeparationRetry(v => v + 1);
      }
      setActionError(cause instanceof Error ? cause.message : "Não foi possível confirmar a alteração da aula conjunta.");
    } finally { writing.current = false; setBusy(false); }
  }

  const join = () => {
    if (!base || !preview || !subject || !canJoin) return;
    void write({
      ...base, acao: "join", turma_origem_id: turmaId, turma_par_id: peer,
      revisao_origem: revisionOf(turmaId), revisao_par: revisionOf(peer),
      tempos: joinPairs.map(pair => ({
        primary_slot_id: pair.primarySlotId, secondary_slot_id: pair.secondarySlotId,
        ...(pair.secondaryFromSlotId ? { secondary_from_slot_id: pair.secondaryFromSlotId } : {}),
      })),
    }, `Aula conjunta criada: ${nameOf(turmaId)} e ${nameOf(peer)} passam a ter ${subject.name} em conjunto.`);
  };

  const adoptLegacy = () => {
    if(!base || legacy?.status!=="ready" || hasLocalChanges ||
       !legacy.slots.some(s=>s.turma_id===turmaId && s.slot_id===cell.slotId))return;
    void write({...base,acao:"adopt_legacy",turma_origem_id:turmaId,turma_par_id:peer,
      confirmation:legacy.confirmation},"Aula conjunta reconhecida. Os horários e registos anteriores mantêm-se.");
  };

  const cancelSeparation = () => {
    if (!canCancel || !preview || !group || !cancelTarget) return;
    void write({
      acao: "cancel_separation", expected_school_id: schoolId, expected_actor_id: preview.actorId,
      ano_letivo_id: yearId, grupo_id: group.group_id, turma_a_separar_id: cancelTarget.turma_id,
    }, "Separação cancelada. As turmas continuam juntas.");
  };

  const separate = () => {
    const effectiveAt = separationOptions.find(date=>date.toISOString()===separateAt);
    const plan = separationPlan;
    if (!base || !group || !subject || !canSeparate || !effectiveAt || !plan ||
        plan.group_id!==group.group_id || plan.leaving_turma_id!==leavingId ||
        Date.parse(plan.effective_from)!==effectiveAt.getTime() || effectiveAt.getTime()<=Date.now() ||
        members.some(member=>!plan.revisions[member.turma_id])) return;
    void write({
      ...base, acao: "separate", grupo_id: group.group_id,
      turma_origem_id: plan.primary_turma_id, turma_par_id: leavingId,
      revisao_origem: plan.revisions[plan.primary_turma_id], revisao_par: plan.revisions[leavingId],
      revisoes: plan.revisions,
      tempos: plan.tempos.map(({primary_slot_id,secondary_slot_id})=>({primary_slot_id,secondary_slot_id})),
      data_efectiva: plan.effective_from,
    }, `Separação marcada: ${nameOf(leavingId)} deixa a aula conjunta a partir de ${formatMoment(effectiveAt)}.`);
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
    if (!base || !group || !subject || !groupAtCell || hasLocalChanges) return;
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
  const confirmLegacyUnlink = () => {
    if (cell.mode !== "separate" || groupState !== "ready" || group || !onLegacyUnlink || hasLocalChanges || busy) return;
    if (!onLegacyUnlink()) setActionError("O quadro mudou. Feche e abra novamente este tempo.");
  };
  const pairTimes = <ul className="space-y-1">{joinPairs.map(pair => <li key={pair.primarySlotId}>
    {sharedLessonTimeLabel(pair.day,pair.start,pair.end)}
    {pair.secondaryFrom && ` — a turma ${nameOf(peer)} passa de ${sharedLessonTimeLabel(pair.secondaryFrom.day,pair.secondaryFrom.start,pair.secondaryFrom.end)} para este tempo.`}
  </li>)}</ul>;
  const confirmButtons = (label: string, onConfirm: () => void, blocked = false) => (
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" className="min-h-11" disabled={busy || blocked} onClick={onConfirm}>
        {busy ? "A gravar…" : label}
      </Button>
      <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={busy}
        onClick={() => setPending(null)}>Voltar</Button>
    </div>
  );

  return (
    <section aria-labelledby={titleId} onKeyDown={event=>{if(event.key==="Escape"&&!busy){event.preventDefault();event.stopPropagation();onClose();}}} className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 text-sm">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id={titleId} ref={heading} tabIndex={-1} className="font-semibold">{cell.mode === "separate" ? "Separar aula conjunta" : "Juntar com outra turma"}</h3>
        <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={busy} onClick={onClose}>Fechar</Button>
      </div>
      <p className="font-medium">{cell.subjectName} · {sharedLessonTimeLabel(cell.day, cell.start, cell.end)}</p>
      {(professorName||roomName)&&<p className="text-muted-foreground">
        {[professorName?`Professor nesta turma: ${professorName}`:null,roomName?`Sala no quadro: ${roomName}`:null].filter(Boolean).join(" · ")}
      </p>}
      {cell.mode === "join" && <>
        {!hasLocalChanges&&<>
          {checkingPeers&&<p role="status" className="text-muted-foreground">A procurar turmas compatíveis neste tempo…</p>}
          {peerError&&<div role="alert">{peerError} <Button type="button" size="sm" variant="outline" onClick={()=>setPeerRetry(n=>n+1)}>Tentar novamente</Button></div>}
          {!checkingPeers&&!peerError&&allTurmas&&compatible.length===0&&<p>Nenhuma turma compatível neste tempo.</p>}
          {compatible.length>0&&<div className="space-y-2">
            <p className="font-medium">Turmas compatíveis com {cell.subjectName}</p>
            <div className="grid gap-2 sm:grid-cols-2">{compatible.map(row=><Button key={row.id} type="button" size="sm"
              variant={peer===row.id?"default":"outline"} aria-pressed={peer===row.id} disabled={busy} className="min-h-11 h-auto whitespace-normal justify-start text-left"
              onClick={()=>choosePeer(row.id)}>{jointTurmaLabel(row)}</Button>)}</div>
          </div>}
        </>}
      </>}
      {loading && <p role="status" className="text-muted-foreground">{peer ? "A comparar as duas turmas…" : "A carregar turmas…"}</p>}
      {error && <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="text-destructive">{error}</p>
        <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => peer ? setPreviewRevision(v => v + 1) : setRevision(v => v + 1)}>Tentar novamente</Button>
      </div>}

      {preview && !subject && <p>A outra turma não tem {cell.subjectName} no currículo publicado.</p>}
      {(hasLocalChanges || preview?.classRevisions.some(row=>row.turmaId===turmaId&&(!row.published||row.hasDraft))) && <div className="space-y-2">
        <p role="status">Publique o quadro desta turma antes de alterar a aula conjunta.</p>
        <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={onClose}>Voltar ao quadro</Button>
      </div>}
      {notice && <p role="status" className="font-medium">{notice}</p>}
      {actionError && <p role="alert" className="text-destructive">{actionError}</p>}
      {subject && <div className="space-y-3 border-t border-border pt-2">
        <p className="text-muted-foreground">{teacherHint[subject.teacherState]}</p>
        {groupState === "loading" && <p role="status" className="text-muted-foreground">A verificar se já existe aula conjunta…</p>}
        {groupState === "error" && <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-destructive">Não foi possível verificar se já existe aula conjunta destas turmas.</p>
          <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => setGroupRevision(v => v + 1)}>Tentar novamente</Button>
        </div>}

        {groupState==="ready" && !group && legacy?.status==="ready" &&
          legacy.slots.some(s=>s.turma_id===turmaId && s.slot_id===cell.slotId) && <div className="space-y-2 rounded-lg border border-border p-3">
          <p className="font-medium">Aula conjunta já publicada</p>
          <p>Turmas: {legacy.members.map(m=>nameOf(m.turma_id)).join(", ")}.</p>
          <ul className="space-y-1">{legacy.slots.filter(s=>s.turma_id===legacy.anchor_id).map(s=>
            <li key={s.occurrence_no}>{sharedLessonTimeLabel(s.day,s.start,s.end)}</li>)}</ul>
          <p className="text-muted-foreground">Reconhecer a ligação permite a chamada conjunta nas próximas aulas, sem alterar os horários nem os registos anteriores.</p>
          {pending==="adopt"?confirmButtons("Confirmar aula conjunta existente",adoptLegacy,hasLocalChanges):
           <Button type="button" size="sm" disabled={busy||hasLocalChanges} onClick={()=>setPending("adopt")}>Reconhecer aula conjunta</Button>}
        </div>}
        {groupState==="ready" && !group && legacy?.status==="ready" &&
          !legacy.slots.some(s=>s.turma_id===turmaId && s.slot_id===cell.slotId) &&
          <p>Esta disciplina já tem uma ligação publicada noutro tempo. Abra o cartão desse tempo para reconhecer a aula conjunta.</p>}
        {groupState==="ready" && !group && legacy?.status==="blocked" && <p>O vínculo actual permanece no horário. Os tempos não formam um grupo inequívoco; mantenha a chamada por turma.</p>}
        {groupState === "ready" && cell.mode === "separate" && (!group || !groupAtCell) && legacy?.status!=="ready" && (
          !group && onLegacyUnlink ? <div className="space-y-2">
            <p>Esta aula usa um vínculo antigo. Retire-o no rascunho e ajuste o tempo, se necessário, antes de republicar.</p>
            {pending === "legacy" ? confirmButtons("Retirar vínculo do rascunho",confirmLegacyUnlink)
              : <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={hasLocalChanges||busy} onClick={() => setPending("legacy")}>Preparar separação</Button>}
          </div> : <p>{group
            ? "Este tempo não pertence à aula conjunta registada. Abra o cartão do tempo de origem."
            : `Se esta aula tiver um vínculo antigo, abra o cartão da turma ${nameOf(peer)} para o preparar no rascunho.`}</p>
        )}
        {groupState === "ready" && cell.mode === "join" && group && !groupAtCell && <p>Esta disciplina já tem uma aula conjunta noutro tempo. Abra o cartão dessa aula.</p>}
        {groupState === "ready" && cell.mode === "join" && !group && legacy?.status!=="ready" && legacy?.status!=="blocked" && <>
          {prerequisiteMessages.length > 0 && <ul className="space-y-1">
            {prerequisiteMessages.map(message => <li key={message} className="font-medium">{message}</li>)}
          </ul>}
          {canJoin ? <>
            {pairTimes}
            {pending === "join" ? <div className="space-y-2 rounded-lg border border-border p-3">
              <p className="font-medium">Juntar {nameOf(turmaId)} e {nameOf(peer)} em {subject.name}?</p>
              <p className="text-muted-foreground">
                As duas turmas passam a ter a mesma aula nos {joinPairs.length === 1 ? "tempo indicado" : `${joinPairs.length} tempos indicados`},
                com o mesmo professor{roomName?" e a mesma sala":""}. Os restantes tempos dos horários não mudam.
              </p>
              {confirmButtons("Confirmar junção", join)}
            </div> : <Button type="button" size="sm" className="min-h-11" disabled={busy}
              onClick={() => setPending("join")}>Juntar turmas</Button>}
          </> : prerequisiteMessages.length === 0 && <p>
            Não foi possível emparelhar os tempos de {subject.name}: a turma {nameOf(peer)} precisa de ter
            a disciplina num tempo coincidente, ou um tempo coincidente livre para onde ela possa passar.
          </p>}
        </>}

        {groupState === "ready" && group && groupAtCell && <div className="space-y-3">
          <div className="space-y-1">
            <p className="font-medium">Aula conjunta activa de {subject.name}</p>
            <p className="text-muted-foreground">Turmas juntas: {members.map(member => nameOf(member.turma_id)).join(", ")}.</p>
            {members.filter(member => member.left_at).map(member => (
              <p key={member.turma_id} className="font-medium">
                {member.separation_error === "SHARED_LESSON_CUTOVER_TOO_CLOSE"
                  ? `A aula de ${nameOf(member.turma_id)} já estava a começar. O horário mantém-se. Cancele esta separação e escolha uma data nova.`
                  : Date.parse(member.left_at!) <= Date.now()
                  ? `A separação de ${nameOf(member.turma_id)} ainda não foi aplicada. O horário mantém-se.`
                  : `A separação de ${nameOf(member.turma_id)} está marcada para ${formatMoment(member.left_at!)}.`}
              </p>
            ))}
            {group.separation_pending && !members.some(member => member.left_at) &&
              <p className="font-medium">Há uma separação marcada para esta aula conjunta.</p>}
          </div>
          {cell.mode === "separate" && cancelTarget && (
            pending === "cancel" ? <div className="space-y-2 rounded-lg border border-border p-3">
              <p className="font-medium">Cancelar a separação de {nameOf(cancelTarget.turma_id)}?</p>
              <p>As turmas continuam juntas no horário actual.</p>
              {confirmButtons("Confirmar cancelamento", cancelSeparation, !canCancel)}
            </div> : <Button type="button" size="sm" variant="outline" className="min-h-11"
              disabled={!canCancel || busy}
              onClick={() => {setActionError("");setPending("cancel");}}>Cancelar separação</Button>
          )}

          {cell.mode === "join" && !members.some(member => member.turma_id === peer) &&
            members.some(member => member.turma_id === turmaId) && <div className="space-y-2 border-t border-border pt-3">
            <p className="font-medium">Juntar a turma {nameOf(peer)} a esta aula conjunta</p>
            {canJoin && pairTimes}
            {prerequisiteMessages.length > 0 && <ul className="space-y-1">
              {prerequisiteMessages.map(message => <li key={message} className="font-medium">{message}</li>)}
            </ul>}
            {canJoin ? pending === "join" ? <div className="space-y-2 rounded-lg border border-border p-3">
              <p className="font-medium">Juntar {nameOf(peer)} às turmas {members.map(member => nameOf(member.turma_id)).join(", ")} em {subject.name}?</p>
              <p className="text-muted-foreground">
                A turma {nameOf(peer)} passa a ter a mesma aula, com o mesmo professor{roomName?" e a mesma sala":""},
                nos {joinPairs.length === 1 ? "tempo indicado acima" : `${joinPairs.length} tempos indicados acima`}.
              </p>
              {confirmButtons("Confirmar junção", join)}
            </div> : <Button type="button" size="sm" className="min-h-11" disabled={busy}
              onClick={() => setPending("join")}>Juntar turma à aula conjunta</Button>
            : prerequisiteMessages.length === 0 && <p>
              Não foi possível emparelhar os tempos de {subject.name} da turma {nameOf(peer)} com os desta aula conjunta.
            </p>}
          </div>}

          {cell.mode === "separate" && !group.separation_pending && !members.some(member => member.left_at) && <div className="space-y-2">
            {separationOptions.length===0 ? <p>Não há próximas aulas conjuntas no quadro.</p> : <label className="grid min-w-0 gap-1 font-medium">
              Separar a partir de · hora de Angola
              <select className={selectClass} value={separateAt} disabled={busy} onChange={event=>{setSeparationPlan(null);setSeparateAt(event.target.value);}}>
                {separationOptions.map(date=><option key={date.toISOString()} value={date.toISOString()}>{formatMoment(date)}</option>)}
              </select>
            </label>}
            {pending === "separate" ? <div className="space-y-2 rounded-lg border border-border p-3">
              <p className="font-medium">Tempos de destino de {nameOf(leavingId)}</p>
              {separationError ? <>
                <p role="alert" className="text-destructive">{separationError}</p>
                <Button type="button" variant="outline" className="min-h-11" onClick={()=>setSeparationRetry(v=>v+1)}>Rever destinos</Button>
              </> : !separationPlan ? <p role="status">A procurar tempos livres…</p> : <>
                <ul className="space-y-1">{separationPlan.tempos.map(row=><li key={row.occurrence_no}>
                  {sharedLessonTimeLabel(row.source.day,row.source.start,row.source.end)} → {sharedLessonTimeLabel(row.destination.day,row.destination.start,row.destination.end)}
                  {" · primeira aula em "}{formatMoment(row.destination.first_at)}
                </li>)}</ul>
                <p className="font-medium">{separationPlan.dissolves_group
                  ? "A aula conjunta termina. Cada turma fica com o seu horário."
                  : `Continuam juntas: ${separationPlan.remaining_turma_ids.map(nameOf).join(", ")}.`}</p>
                {separationPlan.new_anchor_turma_id && <p>Turma de referência: {nameOf(separationPlan.new_anchor_turma_id)}.</p>}
                <p>Matrículas activas nesta disciplina: {Object.entries(separationPlan.counts_by_turma)
                  .map(([id,count])=>`${nameOf(id)} ${count}`).join(" · ")}.</p>
                <p className="text-muted-foreground">O horário anterior mantém-se até à separação. Se já não houver tempo para aplicar a mudança antes da aula, o horário mantém-se.</p>
                {confirmButtons("Confirmar separação", separate)}
              </>}
              {!separationPlan&&<Button type="button" variant="outline" className="min-h-11" onClick={()=>setPending(null)}>Voltar</Button>}
            </div> : <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={busy || !canSeparate || !separateAt}
              onClick={() => {setSeparationPlan(null);setPending("separate");}}>Ver destinos da separação</Button>}
          </div>}

          {cell.mode === "separate" && !group.separation_pending && !members.some(member => member.left_at) && <details className="space-y-2 border-t border-border pt-3">
            <summary className="font-medium">Editar aula conjunta</summary>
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
              disabled={busy || hasLocalChanges || (!roomChanged && editTempos.length === 0) || members.some(member => !revisionOf(member.turma_id))}
              onClick={() => setPending("edit")}>Editar aula conjunta</Button>}
          </details>}
        </div>}
      </div>}
    </section>
  );
}
