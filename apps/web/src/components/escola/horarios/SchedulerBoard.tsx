"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { normalizarJanela } from "@/lib/horarios/janela-disciplina";
import {
  DndContext,
  DragOverlay,
  type DragEndEvent,
  type DragStartEvent,
  useDraggable,
  useDroppable,
  KeyboardSensor, PointerSensor, useSensor, useSensors, MeasuringStrategy } from "@dnd-kit/core";
import type { TeacherBusy, TeacherBusyMap } from "@/lib/horarios/teacher-occupancy";
import { teacherBusyText } from "@/lib/horarios/teacher-occupancy";
import { AnchoredPanel } from "./AnchoredPanel";
import { SubjectEntry } from "./SubjectEntry";
import { AlertOctagon, Check, GripVertical, Save, Wand2, Plus, ArrowLeftRight, Ellipsis, X } from "lucide-react"; // Adicionei Trash se precisar limpar

// --- TYPES ---
export type SchedulerSlot = {
  id: string;
  labelDefault: string;
  tipo: "aula" | "intervalo";
  horariosPorDia?: Record<string, string>;
  intervalosPorDia?: Record<string, boolean>;
  /** Tempos de outro turno ou fora da grelha: secção à parte, por baixo. */
  seccao?: string;
};

export type SchedulerAula = {
  id: string;
  cursoMatrizId?: string | null;
  disciplina: string;
  sigla: string;
  professor: string;
  professorId?: string | null;
  salaId?: string | null;
  cor: string;
  temposTotal: number;
  temposAlocados: number;
  conflito?: boolean;
  missingLoad?: boolean;
  janelaHorario?: string | null;
};

export type JointCellMode = "join" | "separate" | "edit";
type JointCellAction = string | readonly { label: string; mode: JointCellMode }[];
const jointCellOptions = (action: JointCellAction | undefined) =>
  typeof action === "string" ? [{ label: action, mode: undefined }] : action ?? [];

type SchedulerBoardProps = {
  diasSemana?: string[];
  tempos?: SchedulerSlot[];
  aulas?: SchedulerAula[];
  grid?: Record<string, string | null>;
  onGridChange?: (grid: Record<string, string | null>) => void;
  /** `sameHour`: a hora já se lê no início da linha. */
  renderBreak?: (slotKey:string, day:string, range:string, sameHour?: boolean) => React.ReactNode;
  onEditTime?: (slotKey: string) => void;
  canEditTimeAt?: (slotKey: string) => boolean;
  /** «Aula fora do horário»: outro turno, sábado ou uma hora escrita. A hora nasce ao colocar; devolve o erro, se houver. */
  elsewhere?: { open: boolean; onChange: (open: boolean) => void; onPlaceAt: (aulaId: string, time: OutsideTime, fromKey?: string) => Promise<string | null> };
  /** O tempo já serve à disciplina, sem criar nada. Preencher usa só estes. */
  slotIsRegular?: (slotKey: string, aulaId: string) => boolean;
  renderTimeEdit?: (slotKey:string)=>React.ReactNode;
  renderDayStart?: (day:string)=>React.ReactNode;
  onBreakDrop?: (source:string,target:string)=>void;
  onSalvar?: (grid: Record<string, string | null>) => void;
  onAutoCompletar?: () => void;
  autoCompleting?: boolean;
  slotLookup?: Record<string, string>;
  slotAllowsAula?: (slotKey: string, aulaId: string) => boolean;
  configureSubjectWindow?: (aula: SchedulerAula) => (()=>void)|null;
  prepareSubjectTime?: (aula: SchedulerAula, dayName: string) => {label:string;onClick:()=>void}|null;
  existingAssignments?: Array<{
    slot_id: string;
    professor_id: string | null;
    sala_id?: string | null;
  }>;
  conflictSlots?: Record<string, boolean>;
  conflictReasons?: Record<string, string[]>;
  /** Onde o professor já está, por célula e disciplina. Ausência não garante que está livre. */
  teacherBusy?: TeacherBusyMap;
  /** Coloca (se preciso) e liga a aula à da outra turma, numa só alteração. */
  onPlaceJoint?: (slotKey: string, aulaId: string) => void;
  jointActions?: Record<string,JointCellAction>;
  jointDraftFeedbackSlot?: string | null;
  jointPicker?: {slotKey:string; content:React.ReactNode} | null;
  jointLinks?: Record<string, readonly string[]>;
  jointPrimaryLabel?: string;
  jointMapDraft?: boolean;
  onJointAction?: (slotKey:string,mode?:JointCellMode)=>void;
  salas?: Array<{ id: string; nome: string }>;
  professores?: Array<{ id: string; nome: string }>;
  onAssignProfessor?: (aula: SchedulerAula, professorUserId: string) => Promise<boolean | void> | boolean | void;
  onRequestProfessor?: (aula: SchedulerAula, slotKey: string) => void;
  canReplaceProfessor?: boolean;
  teacherPicker?: {slotKey:string; content:React.ReactNode} | null;
  turmaSala?: string | null;
  showRoomControl?: boolean;
  onRequestTurmaSala?: () => void;
  onAssignTurmaSala?: (salaId: string) => Promise<boolean | void> | boolean | void;
  onAutoConfigurarCargas?: () => void;
  autoConfiguring?: boolean;
  onPublicar?: (grid: Record<string, string | null>) => void;
  externalActions?: boolean;
  canPublicar?: boolean;
  publishDisabledReason?: string;
  publishing?: boolean;
  busy?: boolean;
  disciplinasLoading?: boolean;
  quadroLoading?: boolean;
  quadroUnavailable?: boolean;
  disciplinasError?: string | null;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
};

// Colours identify subjects, never publication or conflict status.
const subjectPalette = [
  "bg-blue-500/15 border-blue-500/50",
  "bg-violet-500/15 border-violet-500/50",
  "bg-teal-500/15 border-teal-500/50",
  "bg-pink-500/15 border-pink-500/50",
  "bg-indigo-500/15 border-indigo-500/50",
  "bg-orange-500/15 border-orange-500/50",
  "bg-cyan-500/15 border-cyan-500/50",
  "bg-lime-500/15 border-lime-500/50",
  "bg-fuchsia-500/15 border-fuchsia-500/50",
  "bg-sky-500/15 border-sky-500/50",
  "bg-purple-500/15 border-purple-500/50",
  "bg-muted border-border",
] as const;

export function timetableSubjectColours(ids: readonly string[]) {
  const result = new Map<string,string>();
  const used = new Set<number>();
  for (const id of [...new Set(ids)].sort()) {
    let hash = 0;
    for (const ch of id) hash = (Math.imul(hash,31)+ch.charCodeAt(0))>>>0;
    let index=hash%subjectPalette.length;
    if (used.size<subjectPalette.length) {
      while(used.has(index)) index=(index+1)%subjectPalette.length;
      used.add(index);
    }
    result.set(id,subjectPalette[index]);
  }
  return result;
}

// --- MONTAGEM: helpers puros (clique-para-colocar, lote, teclado) ---
export type TimetableGrid = Record<string, string | null>;

/** Progresso honesto: sem carga definida não se inventa denominador. */
export function timetableProgress(aula: Pick<SchedulerAula, "temposAlocados" | "temposTotal" | "missingLoad">) {
  const allocated = aula.temposAlocados;
  const expected = !aula.missingLoad && aula.temposTotal > 0 ? aula.temposTotal : null;
  return {
    allocated,
    expected,
    complete: expected !== null && allocated === expected,
    excess: expected !== null && allocated > expected,
    label: expected === null
      ? `${allocated} tempos · sem carga definida`
      : `${allocated}/${expected} tempos${allocated === expected ? " · completa" : allocated > expected ? " · acima da carga" : ""}`,
  };
}

/** Quantos tempos faltam para a carga; null quando a escola não a definiu. */
export function missingLessons(aula: Pick<SchedulerAula, "temposAlocados" | "temposTotal" | "missingLoad">) {
  const { expected, allocated } = timetableProgress(aula);
  return expected === null ? null : Math.max(0, expected - allocated);
}

/** Colocar a disciplina «na mão»: vazio coloca, outra substitui, a mesma retira. */
export function placeSelectedInGrid(grid: TimetableGrid, slotKey: string, aulaId: string) {
  const previous = grid[slotKey] ?? null;
  if (previous === aulaId) return { grid: { ...grid, [slotKey]: null }, action: "removed" as const, previous };
  return { grid: { ...grid, [slotKey]: aulaId }, action: previous ? "replaced" as const : "placed" as const, previous };
}

export type TimetableBatchChange = { slotKey: string; dia: string; aulaId: string };
export type TimetableBatchPlan = { grid: TimetableGrid; changes: TimetableBatchChange[] };

/** «Repetir este dia»: copia para tempos livres dos outros dias; nunca substitui nem passa da carga. */
export function planRepeatDay(args: { grid: TimetableGrid; diasSemana: readonly string[]; tempoIds: readonly string[]; sourceDay: string; slotLookup?: Record<string, string>; canUseSlot?: (slotKey: string, aulaId: string) => boolean; missingOf?: (aulaId: string) => number | null }): TimetableBatchPlan {
  const { grid, diasSemana, tempoIds, sourceDay, slotLookup, canUseSlot, missingOf } = args;
  const next = { ...grid };
  const placed: Record<string, number> = {};
  const changes: TimetableBatchChange[] = [];
  for (const dia of diasSemana) {
    if (dia === sourceDay) continue;
    for (const tempoId of tempoIds) {
      const sourceKey = `${sourceDay}-${tempoId}`;
      const targetKey = `${dia}-${tempoId}`;
      const aulaId = grid[sourceKey];
      if (!aulaId || grid[targetKey] || !slotLookup?.[sourceKey] || !slotLookup?.[targetKey]) continue;
      if (canUseSlot && !canUseSlot(targetKey, aulaId)) continue;
      if ((placed[aulaId] ?? 0) >= (missingOf?.(aulaId) ?? Infinity)) continue;
      placed[aulaId] = (placed[aulaId] ?? 0) + 1;
      next[targetKey] = aulaId;
      changes.push({ slotKey: targetKey, dia, aulaId });
    }
  }
  return { grid: next, changes };
}

/** Preenche tempos livres existentes com X; nunca substitui. Com carga definida, coloca só os que
 * faltam, cada um no dia com menos aulas de X. */
export function planFillFreeSlots(args: { grid: TimetableGrid; diasSemana: readonly string[]; tempoIds: readonly string[]; aulaId: string; slotLookup?: Record<string, string>; canUseSlot?: (slotKey: string, aulaId: string) => boolean; missing?: number | null }): TimetableBatchPlan {
  const { grid, diasSemana, tempoIds, aulaId, slotLookup, canUseSlot, missing } = args;
  const next = { ...grid };
  const days = diasSemana.map((dia) => ({
    dia,
    count: tempoIds.filter((tempoId) => grid[`${dia}-${tempoId}`] === aulaId).length,
    free: tempoIds.map((tempoId) => `${dia}-${tempoId}`).filter((slotKey) => !grid[slotKey] && slotLookup?.[slotKey] && (!canUseSlot || canUseSlot(slotKey, aulaId))),
    take: 0,
  }));
  for (let left = missing ?? Infinity; left > 0; left--) {
    const day = days.filter((item) => item.take < item.free.length).sort((a, b) => a.count - b.count)[0];
    if (!day) break;
    day.take++; day.count++;
  }
  const changes = days.flatMap(({ dia, free, take }) => free.slice(0, take).map((slotKey) => ({ slotKey, dia, aulaId })));
  for (const { slotKey } of changes) next[slotKey] = aulaId;
  return { grid: next, changes };
}

/** Navegação por setas sobre a matriz tempos × dias, saltando tempos inexistentes. */
export function sameTimetableGrid(a: TimetableGrid, b: TimetableGrid) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => (a[key] ?? null) === (b[key] ?? null));
}

export function nextTimetableSlotKey(rows: ReadonlyArray<ReadonlyArray<string | null>>, current: string, direction: "up" | "down" | "left" | "right"): string | null {
  let row = -1, col = -1;
  rows.forEach((cells, r) => cells.forEach((key, c) => { if (key === current) { row = r; col = c; } }));
  if (row < 0) return null;
  const dr = direction === "up" ? -1 : direction === "down" ? 1 : 0;
  const dc = direction === "left" ? -1 : direction === "right" ? 1 : 0;
  let r = row + dr, c = col + dc;
  while (r >= 0 && r < rows.length && c >= 0 && c < (rows[r]?.length ?? 0)) {
    const key = rows[r]?.[c];
    if (key) return key;
    r += dr; c += dc;
  }
  return null;
}

// A hora vive na barra lateral: a mais comum entre os dias daquele tempo.
// A célula só mostra a sua quando esse dia é diferente.
const horaSimples=(range?:string)=>(range??"").replace(/\s*[-–—]\s*/,"–");
export function commonTimetableRange(tempo:{labelDefault:string;horariosPorDia?:Record<string,string>;intervalosPorDia?:Record<string,boolean>},dias:readonly string[]) {
  const all=dias.filter(dia=>tempo.horariosPorDia?.[dia]);
  const aulas=all.filter(dia=>!tempo.intervalosPorDia?.[dia]);
  const count=new Map<string,number>();
  for(const dia of aulas.length?aulas:all){const range=horaSimples(tempo.horariosPorDia![dia]);count.set(range,(count.get(range)??0)+1);}
  return [...count].reduce<[string,number]|null>((best,item)=>!best||item[1]>best[1]?item:best,null)?.[0]??horaSimples(tempo.labelDefault);
}

// --- COMPONENT ---
export function SchedulerBoard({
  diasSemana = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta"],
  tempos,
  aulas,
  grid: controlledGrid,
  onGridChange,
  onEditTime, canEditTimeAt, elsewhere, slotIsRegular, renderBreak, renderTimeEdit, renderDayStart, onBreakDrop,
  onSalvar,
  onAutoCompletar,
  autoCompleting,
  slotLookup,
  slotAllowsAula,
  configureSubjectWindow,
  prepareSubjectTime,
  existingAssignments = [],
  conflictSlots: externalConflictSlots,
  conflictReasons: externalConflictReasons,
  teacherBusy, onPlaceJoint,
  jointActions,
  jointDraftFeedbackSlot,
  jointPicker, jointLinks, jointPrimaryLabel, jointMapDraft,
  onJointAction,
  salas,
  professores,
  onAssignProfessor,
  onRequestProfessor,
  canReplaceProfessor = false,
  teacherPicker,
  turmaSala,
  showRoomControl = true,
  onAssignTurmaSala,
  onRequestTurmaSala,
  onPublicar,
  canPublicar = true,
  publishDisabledReason,
  publishing,
  externalActions = false,
  busy = false,
  disciplinasLoading = false,
  quadroLoading = false,
  quadroUnavailable = false,
  disciplinasError = null,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}: SchedulerBoardProps) {
  const [grid, setGrid] = useState<Record<string, string | null>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dragSource, setDragSource] = useState<string | null>(null);
  const [timeRow, setTimeRow] = useState<string | null>(null);
  const [editingSlot, setEditingSlot] = useState<string | null>(null);
  const [movingSlot,setMovingSlot] = useState<{key:string;aulaId:string}|null>(null);
  const [layout, setLayout] = useState<"auto"|"day"|"week">("auto");
  const [compact, setCompact] = useState(false);
  const [disciplineSearch, setDisciplineSearch] = useState("");
  const [selectedDay, setSelectedDay] = useState(diasSemana[0] ?? "Segunda");
  const [selectedAulaId, setSelectedAulaId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [lastPlaced, setLastPlaced] = useState<{ slotKey: string; aulaId: string; replaced?: string } | null>(null);
  const [batchDay, setBatchDay] = useState(diasSemana[0] ?? "Segunda");
  const [batchPreview, setBatchPreview] = useState<{ kind: "repeat" | "fill"; plan: TimetableBatchPlan } | null>(null);
  const [actionsSlot, setActionsSlot] = useState<string | null>(null);
  const [jointBlockedSlot, setJointBlockedSlot] = useState<string | null>(null);
  const [change, setChange] = useState<{ text: string; grid: TimetableGrid } | null>(null);
  const [entrySeed, setEntrySeed] = useState("");
  const [busyNotice, setBusyNotice] = useState<{ slotKey: string; title: string; when: string } | null>(null);

  // Sem distância mínima o arrasto começa ao premir e engole o clique que pega na disciplina.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const dragEndedAt = React.useRef(0);
  const boardRef = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = boardRef.current;
    if (!node) return;
    const measure = () => setCompact(node.clientWidth < 960);
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize",measure);
      return () => window.removeEventListener("resize",measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const dayMode = layout === "day" || (layout === "auto" && compact);
  const activeDay = diasSemana.includes(selectedDay) ? selectedDay : (diasSemana[0] ?? "Segunda");
  const [assigningProfessor, setAssigningProfessor] = useState<SchedulerAula | null>(null);
  const assignmentOpen=Boolean(teacherPicker||jointPicker);
  const requestProfessor=(aula:SchedulerAula,slotKey:string)=>{if(busy||assignmentOpen)return;setSelectedDay(slotKey.split('-')[0]);if(onRequestProfessor)onRequestProfessor(aula,slotKey);else if(onAssignProfessor)setAssigningProfessor(aula);};
  const [assigningTurmaSala, setAssigningTurmaSala] = useState(false);
  const currentGrid = controlledGrid ?? grid;

  // Sincroniza grid externo
  useEffect(() => {
    if (controlledGrid) setGrid(controlledGrid);
  }, [controlledGrid]);

  const subjectColours = useMemo(()=>timetableSubjectColours((aulas??[]).map(aula=>aula.id)),[aulas]);
  const estoque = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const value of Object.values(currentGrid)) {
      if (!value) continue;
      counts[value] = (counts[value] || 0) + 1;
    }

    return (aulas || []).map(aula=>({...aula,cor:subjectColours.get(aula.id)??"bg-muted border-border",temposAlocados:counts[aula.id]??0}));
  }, [aulas, currentGrid, subjectColours]);

  const visibleDisciplines = useMemo(() => {
    const query = disciplineSearch.trim().toLocaleLowerCase("pt");
    return query ? estoque.filter(aula => aula.disciplina.toLocaleLowerCase("pt").includes(query)) : estoque;
  }, [estoque, disciplineSearch]);
  const aulaById = useMemo(() => new Map(estoque.map((aula) => [aula.id, aula])), [estoque]);

  // existingAssignments contains this turma's saved version, not other turmas.
  // Cross-turma conflicts are checked by the server when publishing.
  const conflictSlots: Record<string, boolean> = { ...externalConflictSlots };
  const conflictReasons: Record<string, string[]> = { ...externalConflictReasons };
  // Um choque que já esteja no quadro fica assinalado; o texto lê-se ao abrir a aula.
  const clashSlots = new Set<string>();
  for (const [key, bySubject] of Object.entries(teacherBusy ?? {})) {
    const clash = currentGrid[key] && !jointLinks?.[key]?.length ? bySubject[currentGrid[key]!] : undefined;
    if (!clash) continue;
    conflictSlots[key] = true;
    if (conflictReasons[key]?.length) continue;
    clashSlots.add(key);
    const text = teacherBusyText(aulaById.get(currentGrid[key]!)?.professor, clash, key.split("-")[0]);
    conflictReasons[key] = [`${text.title}. ${text.when}`];
  }
  const canUseSlot = useCallback((slotKey: string, aulaId: string) => !slotAllowsAula || slotAllowsAula(slotKey, aulaId), [slotAllowsAula]);
  // Preenchimentos automáticos nunca criam um choque conhecido.
  const canFillSlot = useCallback((slotKey: string, aulaId: string) => canUseSlot(slotKey, aulaId) && slotIsRegular?.(slotKey, aulaId) !== false && !teacherBusy?.[slotKey]?.[aulaId], [canUseSlot, slotIsRegular, teacherBusy]);
  const timeEditable = (slotKey: string) => canEditTimeAt?.(slotKey) !== false;
  const placeJoint = (slotKey: string, aulaId: string) => { if (busy || assignmentOpen || !onPlaceJoint) return; setSelectedDay(slotKey.split("-")[0]); setActionsSlot(null); setLastPlaced(null); onPlaceJoint(slotKey, aulaId); };
  const windowBlocked = "Esta disciplina só pode ocupar os tempos da janela configurada.";

  // --- DND HANDLERS (Otimizados) ---
  const handleDragStart = useCallback((event: DragStartEvent) => {
    const baseId = event.active.data.current?.baseId as string | undefined;
    setMovingSlot(null);
    setActionsSlot(null);
    setActiveId(baseId ?? (event.active.id as string));
    setDragSource((event.active.data.current?.sourceSlot as string | undefined) ?? null);
  }, []);

  const updateGrid = useCallback((nextGrid: Record<string, string | null>) => {
    setGrid(nextGrid);
    onGridChange?.(nextGrid);
  }, [onGridChange]);

  // Alteração com aviso visível e Desfazer. O aviso só vive enquanto o quadro
  // mostra exactamente esta alteração: nunca oferece desfazer outra coisa.
  const applyChange = useCallback((nextGrid: Record<string, string | null>, text: string) => {
    updateGrid(nextGrid);
    setJointBlockedSlot(null);
    setChange({ text, grid: nextGrid });
    setAnnouncement(text);
  }, [updateGrid]);
  useEffect(() => { if (change && !sameTimetableGrid(change.grid, currentGrid)) setChange(null); }, [change, currentGrid]);
  useEffect(() => {
    if (!change) return;
    const timer = window.setTimeout(() => setChange(null), 10000);
    return () => window.clearTimeout(timer);
  }, [change]);

  // Aula conjunta: uma única aula física de várias turmas. Este quadro só tem a
  // parte desta turma, por isso nunca a muda sozinho: encaminha para o painel
  // que altera todas as turmas ou separa esta. O servidor mantém a recusa final.
  const jointBlocked = useCallback((...keys: string[]) => {
    const key = keys.find((item) => jointLinks?.[item]?.length);
    if (!key) return false;
    setJointBlockedSlot(key);
    setChange(null);
    setMovingSlot(null);
    setAnnouncement(jointBlockedText(jointLinks![key]));
    return true;
  }, [jointLinks]);
  useEffect(() => { if (jointBlockedSlot && !jointLinks?.[jointBlockedSlot]?.length) setJointBlockedSlot(null); }, [jointBlockedSlot, jointLinks]);
  const manageJoint = (key: string, mode: JointCellMode) => {
    const options = jointCellOptions(jointActions?.[key]);
    const option = mode === "join" ? options.find((item) => item.mode === "join" || (!item.mode && !jointLinks?.[key]?.length)) : options.find((item) => item.mode === "separate") ?? (mode === "separate" ? options.find((item) => !item.mode) : undefined); // sem modo: ligação ainda em rascunho
    return option && onJointAction ? () => { setJointBlockedSlot(null); setActionsSlot(null); setSelectedDay(key.split("-")[0]); onJointAction(key, mode); } : undefined;
  };

  // Só avisa quem tenta: o professor já dá aula noutra turma a esta hora. Nada muda
  // no quadro e a disciplina continua na mão para escolher outra.
  const teacherBlocked = useCallback((slotKey: string, aulaId: string) => {
    const clash = teacherBusy?.[slotKey]?.[aulaId];
    if (!clash || clash.join && onPlaceJoint) return false;
    const text = teacherBusyText(aulaById.get(aulaId)?.professor, clash, slotKey.split("-")[0]);
    setBusyNotice({ slotKey, ...text });
    setAnnouncement(`${text.title}. ${text.when}`);
    return true;
  }, [aulaById, onPlaceJoint, teacherBusy]);

  /** false: não coube; quem escrevia fica no mesmo tempo. */
  const handleSelectSlot = useCallback((slotKey: string, disciplinaId: string | null) => {
    if (busy || assignmentOpen || !slotLookup?.[slotKey] || (disciplinaId && !aulaById.has(disciplinaId))) return;
    if ((currentGrid[slotKey] ?? null) === disciplinaId || jointBlocked(slotKey)) return;
    if (disciplinaId && !canUseSlot(slotKey, disciplinaId)) { setAnnouncement(windowBlocked); return; }
    if (disciplinaId && teacherBlocked(slotKey, disciplinaId)) return false;
    updateGrid({ ...currentGrid, [slotKey]: disciplinaId });
  }, [aulaById, busy, assignmentOpen, canUseSlot, currentGrid, jointBlocked, slotLookup, teacherBlocked, updateGrid]);

  const moveLesson = useCallback((source:string,target:string,aulaId:string)=>{
    if(busy||assignmentOpen||source===target||!slotLookup?.[source]||!slotLookup?.[target]||currentGrid[source]!==aulaId)return false;
    if(jointBlocked(source,target))return false;
    const displaced=currentGrid[target];
    if(!canUseSlot(target,aulaId)||displaced&&!canUseSlot(source,displaced)){setAnnouncement(windowBlocked);return false;}
    if(teacherBlocked(target,aulaId)||displaced&&teacherBlocked(source,displaced))return false;
    const nome=(id:string)=>aulaById.get(id)?.disciplina??"Aula";
    applyChange({...currentGrid,[source]:displaced??null,[target]:aulaId},displaced?`${nome(aulaId)} trocada com ${nome(displaced)}.`:`${nome(aulaId)} movida para ${target.split("-")[0]}.`);
    setMovingSlot(null);setLastPlaced(null);
    return true;
  },[busy,assignmentOpen,slotLookup,currentGrid,canUseSlot,applyChange,aulaById,jointBlocked,teacherBlocked]);
  const startMove=(key:string)=>{
    const aulaId=currentGrid[key];
    if(busy||assignmentOpen||!aulaId||jointBlocked(key))return;
    setSelectedAulaId(null);setEditingSlot(null);setActionsSlot(null);setMovingSlot({key,aulaId});
    setAnnouncement("Escolha o tempo de destino para mover ou trocar a aula.");
  };
  const canFinishMove=(key:string)=>{
    if(!movingSlot||movingSlot.key===key||!slotLookup?.[key]||jointLinks?.[key]?.length)return false;
    const displaced=currentGrid[key];
    const fits=(slot:string,id:string)=>{const clash=teacherBusy?.[slot]?.[id];return canUseSlot(slot,id)&&(!clash||Boolean(clash.join&&onPlaceJoint));};
    return fits(key,movingSlot.aulaId)&&(!displaced||fits(movingSlot.key,displaced));
  };
  /** Remanejar uma aula em choque: as horas em que a turma e o professor estão livres. */
  const freeHours=(key:string)=>{
    const aulaId=currentGrid[key];
    if(!aulaId||jointLinks?.[key]?.length||!teacherBusy?.[key]?.[aulaId])return null;
    return diasSemana.flatMap(dia=>(tempos??[]).filter(tempo=>tempo.tipo!=="intervalo"&&!tempo.intervalosPorDia?.[dia]).map(tempo=>`${dia}-${tempo.id}`))
      .filter(slot=>slotLookup?.[slot]&&!currentGrid[slot]&&canFillSlot(slot,aulaId));
  };
  const hourLabel=(key:string)=>{const dia=key.split("-")[0],tempo=tempos?.find(item=>key===`${dia}-${item.id}`);return `${dia}, ${tempo?.horariosPorDia?.[dia]||tempo?.labelDefault||""}`;};
  const relocate=(from:string,to:string)=>{
    const aulaId=currentGrid[from];
    if(!aulaId||!moveLesson(from,to,aulaId))return;
    setActionsSlot(null);setSelectedDay(to.split("-")[0]);focusSlot(to);
  };
  const finishMove=(key:string)=>{if(movingSlot)moveLesson(movingSlot.key,key,movingSlot.aulaId);};
  useEffect(()=>{if(movingSlot&&currentGrid[movingSlot.key]!==movingSlot.aulaId)setMovingSlot(null);},[currentGrid,movingSlot]);

  // Clicar e arrastar põem a disciplina da mesma maneira, com o mesmo aviso.
  const putLesson = useCallback((slotKey: string, aula: SchedulerAula, nextGrid: Record<string, string | null>, previous: string | null) => {
    updateGrid(nextGrid);
    const replaced = previous ? aulaById.get(previous) : undefined;
    setLastPlaced({ slotKey, aulaId: aula.id, replaced: replaced?.disciplina });
    const progress = timetableProgress({ ...aula, temposAlocados: Object.values(nextGrid).filter((id) => id === aula.id).length });
    setAnnouncement(`${aula.disciplina} colocada em ${slotKey.split("-")[0]}${replaced ? `, a substituir ${replaced.disciplina}` : ""}. ${progress.label}.${progress.excess ? " Pode desfazer com Ctrl+Z." : ""}`);
  }, [aulaById, updateGrid]);

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    setDragSource(null);
    dragEndedAt.current = Date.now();

    const target = over?.id as string | undefined;
    const baseId = active.data.current?.baseId as string | undefined;
    const source = active.data.current?.sourceSlot as string | undefined;
    const breakKey=active.data.current?.breakKey as string|undefined;
    if(breakKey){
      if(!busy&&!assignmentOpen&&target&&slotLookup?.[target])onBreakDrop?.(breakKey,target);
      return;
    }
    // A cancelled drop must never remove an existing lesson.
    if (busy || assignmentOpen || !target || !baseId || !aulaById.has(baseId) || source === target) return;
    if (target !== "trash" && !slotLookup?.[target]) return;
    if (jointBlocked(...[source, target].filter((key): key is string => !!key && key !== "trash"))) return;
    if (target !== "trash" && !canUseSlot(target, baseId)) { setAnnouncement(windowBlocked); return; }
    if (source && (!slotLookup?.[source]||currentGrid[source]!==baseId)) return;
    if(source&&target!=="trash"){moveLesson(source,target,baseId);return;}
    if (target === "trash") {
      if (!source) return;
      setLastPlaced(null);
      applyChange({ ...currentGrid, [source]: null }, `${aulaById.get(baseId)?.disciplina ?? "Aula"} retirada de ${source.split("-")[0]}.`);
      return;
    }
    const previous = currentGrid[target] ?? null;
    if (previous === baseId) return;
    if (!previous && onPlaceJoint && teacherBusy?.[target]?.[baseId]?.join) { setLastPlaced(null); onPlaceJoint(target, baseId); return; }
    if (teacherBlocked(target, baseId)) return;
    putLesson(target, aulaById.get(baseId)!, { ...currentGrid, [target]: baseId }, previous);
  }, [onBreakDrop, aulaById, busy, assignmentOpen, canUseSlot, currentGrid, slotLookup, putLesson, onPlaceJoint, teacherBusy, moveLesson,applyChange,jointBlocked,teacherBlocked]);

  const selectedAula = selectedAulaId ? aulaById.get(selectedAulaId) : undefined;
  const changeSubjectWindow=selectedAula ? configureSubjectWindow?.(selectedAula) : null;
  const focusedWindowAula = activeId ? aulaById.get(activeId) : selectedAula;
  const elsewhereOpen = Boolean(elsewhere?.open);
  // Assinalar só ajuda quando a disciplina tem tempos próprios, não quando todos servem.
  const windowTargets = useMemo(() => {
    if (!slotAllowsAula || !focusedWindowAula || elsewhereOpen || normalizarJanela(focusedWindowAula.janelaHorario)==="turno_da_turma") return null;
    return new Set(Object.keys(slotLookup??{}).filter(key=>canUseSlot(key,focusedWindowAula.id)));
  },[slotAllowsAula,focusedWindowAula,slotLookup,canUseSlot,elsewhereOpen]);
  // Se a disciplina só cabe na secção de baixo, ou se foi pedido outro turno, mostra-a logo.
  useEffect(() => {
    const onlyBelow = windowTargets?.size && [...windowTargets].every((key) => tempos?.find((tempo) => key.endsWith(`-${tempo.id}`))?.seccao);
    if (elsewhereOpen || selectedAulaId && onlyBelow) boardRef.current?.querySelector("[data-shift-section]")?.scrollIntoView?.({ block: "nearest" });
  // Só ao pegar na disciplina ou ao abrir, nunca a cada aula colocada.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAulaId, elsewhereOpen]);
  // Gravar desactiva o quadro por instantes e o foco perde-se: volta à disciplina na mão.
  useEffect(() => {
    if (busy || !selectedAulaId || assignmentOpen) return;
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.getAttribute("role") === "dialog") boardRef.current?.querySelector<HTMLElement>('[data-discipline-card][aria-pressed="true"]')?.focus({ preventScroll: true });
  }, [assignmentOpen, busy, elsewhereOpen, selectedAulaId]);
  useEffect(() => { if (elsewhereOpen && !dayMode && !selectedAulaId && !movingSlot) elsewhere?.onChange(false); }, [dayMode, elsewhere, elsewhereOpen, movingSlot, selectedAulaId]);
  useEffect(() => { if (selectedAulaId && !aulaById.has(selectedAulaId)) setSelectedAulaId(null); }, [aulaById, selectedAulaId]);

  const inHand = movingSlot?.aulaId ?? focusedWindowAula?.id;
  const toggleSelectedAula = useCallback((aula: SchedulerAula) => {
    if (busy || assignmentOpen || Date.now() - dragEndedAt.current < 300) return;
    setMovingSlot(null);
    setActionsSlot(null);
    if (selectedAulaId === aula.id) { setSelectedAulaId(null); setAnnouncement(`${aula.disciplina} largada.`); }
    else { setSelectedAulaId(aula.id); setAnnouncement(`${aula.disciplina} na mão. Clique nos tempos para colocar em sequência. Esc larga.`); }
  }, [assignmentOpen, busy, selectedAulaId]);

  const placeAt = useCallback((slotKey: string) => {
    if (busy || assignmentOpen || !selectedAula || !slotLookup?.[slotKey]) return;
    if (Date.now() - dragEndedAt.current < 300) return;
    if (jointBlocked(slotKey)) return;
    if (!canUseSlot(slotKey, selectedAula.id) && currentGrid[slotKey] !== selectedAula.id) { setAnnouncement(windowBlocked); return; }
    if (currentGrid[slotKey] !== selectedAula.id && teacherBlocked(slotKey, selectedAula.id)) return;
    const result = placeSelectedInGrid(currentGrid, slotKey, selectedAula.id);
    if (result.action === "removed") {
      updateGrid(result.grid);
      setLastPlaced(null);
      setAnnouncement(`${selectedAula.disciplina} retirada de ${slotKey.split("-")[0]}.`);
      return;
    }
    putLesson(slotKey, selectedAula, result.grid, result.previous);
  }, [assignmentOpen, busy, canUseSlot, currentGrid, jointBlocked, putLesson, selectedAula, slotLookup, teacherBlocked, updateGrid]);

  const clearAt = useCallback((slotKey: string) => {
    if (busy || assignmentOpen || !slotLookup?.[slotKey] || !currentGrid[slotKey] || jointBlocked(slotKey)) return;
    const aula = aulaById.get(currentGrid[slotKey]!);
    setLastPlaced(null);
    setActionsSlot(null);
    applyChange({ ...currentGrid, [slotKey]: null }, `${aula?.disciplina ?? "Disciplina"} retirada de ${slotKey.split("-")[0]}.`);
  }, [assignmentOpen, aulaById, applyChange, busy, currentGrid, jointBlocked, slotLookup]);

  const tempoIds = useMemo(() => (tempos ?? []).filter((tempo) => tempo.tipo !== "intervalo").map((tempo) => tempo.id), [tempos]);
  // Repetir um dia copia só o turno da turma.
  const ownTempoIds = useMemo(() => (tempos ?? []).filter((tempo) => tempo.tipo !== "intervalo" && !tempo.seccao).map((tempo) => tempo.id), [tempos]);
  const missingOf = useCallback((aulaId: string) => { const aula = aulaById.get(aulaId); return aula ? missingLessons(aula) : null; }, [aulaById]);
  const repeatableDays = useMemo(() => diasSemana.filter((sourceDay) => planRepeatDay({ grid: currentGrid, diasSemana, tempoIds: ownTempoIds, sourceDay, slotLookup, canUseSlot: canFillSlot, missingOf }).changes.length > 0), [canFillSlot, currentGrid, diasSemana, missingOf, slotLookup, ownTempoIds]);
  const effectiveBatchDay = repeatableDays.includes(batchDay) ? batchDay : (repeatableDays[0] ?? diasSemana[0] ?? "Segunda");
  const repeatPlan = useMemo(() => planRepeatDay({ grid: currentGrid, diasSemana, tempoIds: ownTempoIds, sourceDay: effectiveBatchDay, slotLookup, canUseSlot: canFillSlot, missingOf }), [canFillSlot, currentGrid, diasSemana, effectiveBatchDay, missingOf, slotLookup, ownTempoIds]);
  const fillPlan = useMemo(() => selectedAula ? planFillFreeSlots({ grid: currentGrid, diasSemana, tempoIds, aulaId: selectedAula.id, slotLookup, canUseSlot: canFillSlot, missing: missingLessons(selectedAula) }) : null, [canFillSlot, currentGrid, diasSemana, selectedAula, slotLookup, tempoIds]);

  // Com carga definida diz-se o que falta; sem ela, só os tempos livres que existem.
  const fillLabel = (() => {
    const count = fillPlan?.changes.length ?? 0, missing = selectedAula ? missingLessons(selectedAula) : null;
    if (missing === null) return `Preencher tempos livres (${count})`;
    if (count < missing) return `Colocar ${count} dos ${missing} que faltam`;
    return missing === 1 ? "Colocar o que falta" : `Colocar os ${missing} que faltam`;
  })();

  const applyBatch = useCallback(() => {
    if (!batchPreview || busy || assignmentOpen) return;
    // Recalcular sobre a grelha actual: a prévia nunca aplica um plano velho.
    const plan = batchPreview.kind === "repeat"
      ? planRepeatDay({ grid: currentGrid, diasSemana, tempoIds: ownTempoIds, sourceDay: effectiveBatchDay, slotLookup, canUseSlot: canFillSlot, missingOf })
      : selectedAula ? planFillFreeSlots({ grid: currentGrid, diasSemana, tempoIds, aulaId: selectedAula.id, slotLookup, canUseSlot: canFillSlot, missing: missingLessons(selectedAula) }) : null;
    setBatchPreview(null);
    if (!plan || !plan.changes.length) { setAnnouncement("Nada para preencher: os tempos livres mudaram entretanto."); return; }
    applyChange(plan.grid, `${plan.changes.length} tempo(s) preenchido(s).`);
    setLastPlaced(null);
  }, [assignmentOpen, batchPreview, canFillSlot, effectiveBatchDay, busy, currentGrid, diasSemana, selectedAula, slotLookup, tempoIds, missingOf, ownTempoIds, applyChange]);

  const focusSlot = useCallback((slotKey: string) => {
    window.setTimeout(() => {
      boardRef.current?.querySelector<HTMLElement>(`[data-timetable-slot="${CSS.escape(slotKey)}"]`)?.focus({ preventScroll: true });
    }, 50);
  }, []);

  useEffect(() => { if (!editingSlot) setEntrySeed(""); }, [editingSlot]);
  const slotRow = useCallback((tempo: SchedulerSlot) => diasSemana.map((dia) => slotLookup?.[`${dia}-${tempo.id}`] ? `${dia}-${tempo.id}` : null), [diasSemana, slotLookup]);
  const slotRows = useMemo(() => (tempos ?? []).filter((tempo) => tempo.tipo !== "intervalo").map(slotRow), [slotRow, tempos]);
  // Escrever em sequência fica dentro da mesma secção.
  const sectionRows = useCallback((slotKey: string | null) => {
    const section = tempos?.find((tempo) => slotKey?.endsWith(`-${tempo.id}`))?.seccao;
    return (tempos ?? []).filter((tempo) => tempo.tipo !== "intervalo" && tempo.seccao === section).map(slotRow);
  }, [slotRow, tempos]);

  // Escrita contínua: depois de preencher, segue para o tempo seguinte (ou dia seguinte).
  const leaveEntry = useCallback((slotKey: string, move: "down" | "right" | "stay") => {
    let next: string | null = slotKey;
    const slotRows = sectionRows(slotKey);
    if (move !== "stay") {
      next = nextTimetableSlotKey(slotRows, slotKey, move);
      if (!next && move === "down") {
        const column = slotRows[0]?.map((_, c) => slotRows.map((cells) => cells[c])).findIndex((cells) => cells.includes(slotKey)) ?? -1;
        next = slotRows.map((cells) => cells[column + 1]).find(Boolean) ?? null;
      }
    }
    setEditingSlot(null);
    // Foco imediato: quem escreve depressa não pode perder a primeira letra seguinte.
    boardRef.current?.querySelector<HTMLElement>(`[data-timetable-slot="${CSS.escape(next ?? slotKey)}"]`)?.focus();
  }, [sectionRows]);

  const boardReady = !quadroUnavailable && !quadroLoading && !disciplinasLoading && tempoIds.length > 0 && estoque.length > 0;

  // Teclado da grelha: só quando o foco está na própria célula.
  const handleCellKeyDown = useCallback((event: React.KeyboardEvent<HTMLElement>, slotKey: string) => {
    if (event.target !== event.currentTarget || busy || assignmentOpen) return;
    const directions = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" } as const;
    const direction = directions[event.key as keyof typeof directions];
    if (direction) {
      const next = nextTimetableSlotKey(slotRows, slotKey, direction);
      if (next) { event.preventDefault(); setSelectedDay(next.split("-")[0]); focusSlot(next); }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (movingSlot) moveLesson(movingSlot.key,slotKey,movingSlot.aulaId);
      else if (selectedAula) placeAt(slotKey);
      else if (dayMode) event.currentTarget.querySelector("select")?.focus();
      else { setSelectedDay(slotKey.split("-")[0]); setEditingSlot(slotKey); }
    } else if (event.key === "Delete" || event.key === "Backspace") {
      if (currentGrid[slotKey]) { event.preventDefault(); clearAt(slotKey); }
    } else if (!dayMode && !movingSlot && !event.ctrlKey && !event.metaKey && !event.altKey && /^[\p{L}\d]$/u.test(event.key)) {
      event.preventDefault();
      if (jointBlocked(slotKey)) return;
      setSelectedAulaId(null); setActionsSlot(null); setSelectedDay(slotKey.split("-")[0]);
      setEntrySeed(event.key); setEditingSlot(slotKey);
    }
  }, [jointBlocked, assignmentOpen, busy, clearAt, currentGrid, dayMode, focusSlot, placeAt, selectedAula, slotRows,movingSlot,moveLesson]);

  // Esc larga a disciplina; Ctrl+Z/Y usam o histórico do editor dono do quadro.
  // Nunca sequestrar teclas dentro de campos, selects ou diálogos.
  const handleBoardKeyDown = useCallback((event: React.KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    // O próprio quadro pode viver num diálogo: só contam os abertos dentro dele.
    const dialog = target.closest("[role='dialog']");
    if (assignmentOpen || target.closest("input, select, textarea, [contenteditable='true']") || dialog && boardRef.current?.contains(dialog)) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLocaleLowerCase("pt") === "z") {
      if (event.shiftKey) { if (onRedo && canRedo) { event.preventDefault(); onRedo(); setAnnouncement("Alteração refeita."); } }
      else if (onUndo && canUndo) { event.preventDefault(); onUndo(); setAnnouncement("Alteração desfeita."); }
    } else if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLocaleLowerCase("pt") === "y") {
      if (onRedo && canRedo) { event.preventDefault(); onRedo(); setAnnouncement("Alteração refeita."); }
    } else if (event.key === "Escape" && actionsSlot) {
      event.preventDefault();
      setActionsSlot(null);
      focusSlot(actionsSlot);
    } else if(event.key==="Escape"&&movingSlot){setMovingSlot(null);setAnnouncement("Movimento cancelado.");}
    else if (event.key === "Escape" && selectedAula) {
      setSelectedAulaId(null);
      setAnnouncement(`${selectedAula.disciplina} largada.`);
    }
  }, [assignmentOpen, canRedo, canUndo, onRedo, onUndo, selectedAula,movingSlot,actionsSlot,focusSlot]);

  // Dentro de um diálogo, Esc cancela primeiro o que está aberto no quadro; só depois fecha o diálogo.
  const escapeTarget = Boolean(!assignmentOpen && (editingSlot || actionsSlot || movingSlot || selectedAulaId));
  useEffect(() => {
    if (!escapeTarget) return;
    const onEscape = (event: KeyboardEvent) => { if (event.key === "Escape" && boardRef.current?.contains(event.target as Node)) event.preventDefault(); };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [escapeTarget]);

  const getAulaById = useCallback((id: string) => aulaById.get(id), [aulaById]);

  const effectiveTurmaSala = useMemo(() => {
    if (turmaSala) return turmaSala;
    const salaId = existingAssignments?.find((item) => item.sala_id)?.sala_id ?? null;
    if (!salaId) return null;
    const sala = (salas || []).find((item) => item.id === salaId);
    return sala?.nome ?? null;
  }, [turmaSala, existingAssignments, salas]);

  const requestTurmaSala = useCallback(() => {
    if (busy) return;
    if (onRequestTurmaSala) onRequestTurmaSala();
    else if (onAssignTurmaSala) setAssigningTurmaSala(true);
  }, [busy, onAssignTurmaSala, onRequestTurmaSala]);
  // Summary conflict counter (outside the board) asks to jump to a conflict:
  // switch to its day when needed, then focus the marked cell. The ring and
  // reason stay on the cell; this only moves attention to it.
  useEffect(() => {
    const onJump = (event: Event) => {
      const slotKey = (event as CustomEvent<{slotKey?: string}>).detail?.slotKey;
      if (!slotKey) return;
      setSelectedDay(slotKey.split("-")[0]);
      window.setTimeout(() => {
        const cell = boardRef.current?.querySelector<HTMLElement>(`[data-timetable-slot="${CSS.escape(slotKey)}"]`);
        cell?.scrollIntoView({block: "center"});
        cell?.focus({preventScroll: true});
      }, 50);
    };
    window.addEventListener("klasse:timetable-jump-to-conflict", onJump);
    return () => window.removeEventListener("klasse:timetable-jump-to-conflict", onJump);
  }, []);

  const relocation = actionsSlot && !dayMode && !assignmentOpen && !movingSlot && !selectedAulaId ? freeHours(actionsSlot) : null;

  // --- RENDERING ---
  // Tempos de outro turno: só os que têm aula, ou os que servem ao que está na mão.
  const tempoVisivel = (tempo: SchedulerSlot, dias: readonly string[]) => !tempo.seccao || timeRow === tempo.id || dias.some((dia) => {
    const key = `${dia}-${tempo.id}`;
    return Boolean(slotLookup?.[key] && (currentGrid[key] || inHand && canUseSlot(key, inHand) || relocation?.includes(key) || editingSlot === key || teacherPicker?.slotKey === key || jointPicker?.slotKey === key || renderTimeEdit?.(key)));
  });
  // «Por dia» escolhe a disciplina em cada tempo, sem nada na mão: aí vêem-se todos.
  const rowsFor = (dias: readonly string[], todos = false) => (tempos ?? []).filter((tempo) => todos && dias.some((dia) => slotLookup?.[`${dia}-${tempo.id}`]) || tempoVisivel(tempo, dias)).map((tempo, index, rows) => ({ tempo, title: tempo.seccao && rows[index - 1]?.seccao !== tempo.seccao ? tempo.seccao : null }));
  const elsewhereButton = elsewhere && !elsewhere.open ? <Button type="button" variant="outline" className="min-h-11" disabled={busy || assignmentOpen} onClick={() => elsewhere.onChange(true)}>Aula fora do horário</Button> : null;
  const outsideForm = (aulaId?: string, fromKey?: string) => elsewhere?.open ? <OutsideTimeForm key={activeDay} initialDay={activeDay} duration={usualDuration(tempos ?? [])} aulas={aulaId ? undefined : aulas} disabled={Boolean(busy || assignmentOpen)}
    onPlace={(chosen, time) => elsewhere.onPlaceAt(aulaId ?? chosen, time, fromKey)}/> : null;
  const overlayItem = useMemo(() => {
    if (!activeId) return null;
    const aula = estoque.find((a) => activeId.startsWith(a.id));
    if (!aula) return null;

    return (
      <div className={`w-40 h-24 rounded-xl shadow-sm p-3 rotate-3 cursor-grabbing bg-card text-foreground border-2 flex flex-col justify-center items-center ${aula.cor}`}>
        <span className="font-sora font-bold text-lg">{aula.sigla}</span>
        <span className="text-xs text-muted-foreground">Alocando...</span>
      </div>
    );
  }, [activeId, estoque]);

  return (
    <div ref={boardRef} data-timetable-board onKeyDown={handleBoardKeyDown} className="min-w-0 w-full space-y-3">
    <p role="status" aria-live="polite" className={announcement===windowBlocked?"text-sm text-destructive":"sr-only"}>{announcement}</p>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div role="group" aria-label="Visualização do horário" className="inline-flex gap-1 rounded-xl border border-border bg-muted/40 p-1">
        <Button type="button" variant={dayMode?"default":"outline"} aria-pressed={dayMode} disabled={assignmentOpen} onClick={()=>{setEditingSlot(null);setActionsSlot(null);setLayout("day");}} className="min-h-11">Por dia</Button>
        <Button type="button" variant={!dayMode?"default":"outline"} aria-pressed={!dayMode} disabled={assignmentOpen} onClick={()=>{setEditingSlot(null);setActionsSlot(null);setLayout("week");}} className="min-h-11">Semana</Button>
      </div>
      {showRoomControl&&(onAssignTurmaSala||onRequestTurmaSala?<button type="button" disabled={busy||assignmentOpen} onClick={requestTurmaSala} className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline">{effectiveTurmaSala?`Sala · ${effectiveTurmaSala} · Alterar`:"Definir sala"}</button>:effectiveTurmaSala?<p className="text-xs text-muted-foreground">{"Sala · "+effectiveTurmaSala}</p>:null)}
    </div>
    {jointLinks&&Object.keys(jointLinks).length>0&&<details className="rounded-xl border border-klasse-green/30 bg-klasse-green/5 px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium">Mapa de aulas conjuntas{jointMapDraft?" · rascunho":""} · {Object.keys(jointLinks).length} {Object.keys(jointLinks).length===1?"tempo":"tempos"} · {[...new Set(Object.values(jointLinks).flat())].join(" · ")}</summary>
      <ul className="mt-2 space-y-1">{Object.entries(jointLinks).map(([key,names])=><li key={key} className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
        <span className="font-medium">{aulaById.get(currentGrid[key]??"")?.disciplina}</span>
        <span className="text-muted-foreground">{key.split("-")[0]} · {tempos?.find(t=>key.endsWith("-"+t.id))?.horariosPorDia?.[key.split("-")[0]]??tempos?.find(t=>key.endsWith("-"+t.id))?.labelDefault}</span>
        <span className="rounded-md bg-klasse-green/10 px-2 py-1">{[jointPrimaryLabel??"Esta turma",...names].join(" + ")}</span>
      </li>)}</ul>
    </details>}
    {/* Uma só faixa: ou o que está na mão, ou os atalhos que servem agora. */}
    {boardReady&&<div data-board-tools className="flex min-h-11 flex-wrap items-center gap-2 text-sm">
      {movingSlot?<><span>Mover {aulaById.get(movingSlot.aulaId)?.disciplina}: escolha o destino.</span>{elsewhereButton}<Button type="button" variant="outline" className="min-h-11" onClick={()=>setMovingSlot(null)}>Cancelar movimento</Button></>
      :selectedAula?<>
        <p className="min-w-0"><strong>{selectedAula.disciplina}</strong>{windowTargets ? windowTargets.size ? ": escolha um dos tempos assinalados." : ": ainda não há tempos nesta janela." : " na mão — clique nos tempos para colocar em sequência."}</p>
        {fillPlan&&fillPlan.changes.length>0&&<Button type="button" variant="outline" className="min-h-11" disabled={busy||assignmentOpen} onClick={()=>setBatchPreview({kind:"fill",plan:fillPlan})}>{fillLabel}</Button>}
        {elsewhereButton}
        {changeSubjectWindow&&<Button type="button" variant="outline" className="min-h-11" disabled={busy||assignmentOpen} onClick={changeSubjectWindow}>Onde leccionar</Button>}
        {windowTargets?.size===0&&(()=>{const setup=prepareSubjectTime?.(selectedAula,activeDay);return setup&&<Button type="button" variant="outline" className="min-h-11" disabled={busy||assignmentOpen} onClick={setup.onClick}>{setup.label}</Button>;})()}
        <Button type="button" variant="outline" className="min-h-11" disabled={busy||assignmentOpen} onClick={()=>toggleSelectedAula(selectedAula)}>Largar</Button>
      </>:<>
        {repeatableDays.length>0&&<>
          <select aria-label="Dia a repetir" value={effectiveBatchDay} disabled={busy||assignmentOpen} onChange={(event)=>setBatchDay(event.target.value)} className="min-h-11 rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground focus:ring-4 focus:ring-klasse-gold/20">
            {repeatableDays.map((dia)=><option key={dia} value={dia}>{dia}</option>)}
          </select>
          <Button type="button" variant="outline" className="min-h-11" disabled={busy||assignmentOpen} onClick={()=>setBatchPreview({kind:"repeat",plan:repeatPlan})}>Repetir este dia ({repeatPlan.changes.length})</Button>
        </>}

      </>}
    </div>}
    {boardReady&&(movingSlot?outsideForm(movingSlot.aulaId,movingSlot.key):selectedAula?outsideForm(selectedAula.id):null)}
    <DndContext measuring={{droppable:{strategy:MeasuringStrategy.Always}}} sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd} onDragCancel={() => { setActiveId(null); setDragSource(null); dragEndedAt.current = Date.now(); }}>
      <fieldset disabled={busy} aria-busy={busy} className="min-w-0 flex flex-col bg-card font-sora rounded-xl border border-border overflow-hidden">
        {dayMode ? <div className="min-w-0 space-y-3 p-2 sm:p-4">
          <div role="group" aria-label="Dia da semana" className="flex flex-wrap gap-1">
            {diasSemana.map(dia=><button key={dia} type="button" aria-pressed={activeDay===dia} aria-label={dia} disabled={assignmentOpen} onClick={()=>{setSelectedDay(dia);setEditingSlot(null);}} className={"min-h-11 min-w-0 flex-1 basis-10 rounded-xl border px-1 text-sm font-semibold "+(activeDay===dia?"border-primary bg-primary text-primary-foreground":"border-border bg-card text-foreground")}><span className="sm:hidden">{dia.slice(0,3)}</span><span className="hidden sm:inline">{dia}</span></button>)}
          </div>
          <h3 className="font-semibold text-foreground">{activeDay}</h3>
          {!assignmentOpen&&renderDayStart?.(activeDay)}
          {quadroUnavailable ? <p role="alert" className="text-sm text-destructive">Horário indisponível.</p> : (quadroLoading || disciplinasLoading) ? <div className="space-y-2" role="status"><p className="text-sm text-muted-foreground">A carregar horário…</p>{!disciplinasLoading && estoque.length>0 && <ul className="divide-y divide-border rounded-xl border border-border">{estoque.map(aula=><li key={aula.id} className="px-3 py-2 text-sm">{aula.disciplina}</li>)}</ul>}</div> : <div className="space-y-2">
            {rowsFor([activeDay], true).map(({tempo,title})=>{
              const key=activeDay+"-"+tempo.id;
              const aula=currentGrid[key]?getAulaById(currentGrid[key]!):undefined;
              const range=tempo.horariosPorDia?.[activeDay]||tempo.labelDefault;
              if(tempo.intervalosPorDia ? tempo.intervalosPorDia[activeDay] : tempo.tipo==="intervalo")return <div key={tempo.id} className="rounded-xl border border-border bg-muted p-3 text-sm text-muted-foreground">{renderBreak?.(key,activeDay,range)??`${range} · Intervalo`}</div>;
              return <React.Fragment key={tempo.id}>{title&&<h4 data-shift-section className="pt-3 text-sm font-semibold text-foreground">{title}</h4>}<DayDrop id={key} available={Boolean(slotLookup?.[key])} data-timetable-slot={key} data-window-target={windowTargets?.has(key)||undefined} tabIndex={slotLookup?.[key]?0:-1} role="group" aria-label={`${activeDay}, ${range}: ${aula?aula.disciplina:"tempo livre"}${selectedAula&&(!windowTargets||windowTargets.has(key))?`. Enter coloca ${selectedAula.disciplina}`:""}`} onKeyDown={event=>handleCellKeyDown(event,key)} onClick={event=>{if(!(event.target as HTMLElement).closest("button, select, input, textarea, a")){if(movingSlot)finishMove(key);else if(selectedAula)placeAt(key);}}} className={"min-w-0 rounded-xl border p-3 focus:ring-4 focus:ring-klasse-gold/20 "+(aula?aula.cor+" border-l-4":"bg-card border-border")+(conflictSlots[key]?" ring-2 ring-destructive border-destructive":windowTargets?.has(key)?" ring-2 ring-klasse-green":"")}>
                <div className="flex flex-wrap items-center justify-between gap-2">{onEditTime&&slotLookup?.[key]&&timeEditable(key)?<button type="button" disabled={assignmentOpen} className="min-h-11 font-mono text-sm font-semibold underline" onClick={()=>onEditTime(key)} aria-label={`Editar tempo: ${activeDay}, ${range}`}>{range}</button>:<p className="font-mono text-sm font-semibold">{range}</p>}{conflictSlots[key]&&<span className="text-sm font-medium text-destructive">Conflito</span>}</div>
                {renderTimeEdit?.(key)}
                {slotLookup?.[key]?<><label className="mt-2 block text-sm"><span className="sr-only">{activeDay}, {range}: disciplina</span><select disabled={assignmentOpen} value={currentGrid[key]??""} onChange={event=>handleSelectSlot(key,event.target.value||null)} className="block min-h-11 w-full min-w-0 rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground focus:ring-4 focus:ring-klasse-gold/20"><option value="">Tempo livre</option>{estoque.filter(item=>canUseSlot(key,item.id)).map(item=><option key={item.id} value={item.id}>{item.disciplina}{item.id!==aula?.id&&teacherBusy?.[key]?.[item.id]?` · ${teacherBusy[key][item.id].join?`juntar com ${teacherBusy[key][item.id].label}`:`professor na ${teacherBusy[key][item.id].short??teacherBusy[key][item.id].label}`}`:""}</option>)}</select></label>
                {aula&&(aula.professorId||onRequestProfessor||onAssignProfessor)&&<div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">{aula.professorId&&<span className="min-w-0 break-words">{aula.professor}</span>}{(!aula.professorId||canReplaceProfessor)&&(onRequestProfessor||onAssignProfessor)&&<Button type="button" variant="outline" disabled={assignmentOpen} onClick={()=>requestProfessor(aula,key)} className="min-h-11">{aula.professorId?"Trocar professor":"Atribuir professor"}</Button>}</div>}</>:<p className="mt-2 text-sm text-muted-foreground">Sem tempo neste dia</p>}
                <div data-day-actions className="mt-2 flex flex-wrap gap-2 empty:hidden">
                  {slotLookup?.[key]&&!jointLinks?.[key]?.length&&(movingSlot?movingSlot.key!==key&&<Button type="button" variant="outline" className="min-h-11" disabled={assignmentOpen} onClick={()=>finishMove(key)}>{aula?"Trocar aqui":"Mover aqui"}</Button>:aula&&!freeHours(key)?.length&&<Button type="button" variant="outline" className="min-h-11" disabled={assignmentOpen} onClick={()=>startMove(key)}>Mover aula</Button>)}
                  {!conflictReasons?.[key]?.length&&onJointAction&&jointCellOptions(jointActions?.[key]).map(({label,mode})=><Button key={label} type="button" variant="outline" disabled={busy||assignmentOpen} className="min-h-11" data-joint-slot={key} data-joint-mode={mode??"join"} onClick={()=>onJointAction(key,mode)}>{label}</Button>)}
                </div>
                {jointLinks?.[key]?.length?<JointNames names={jointLinks[key]} className="mt-2 rounded-lg bg-klasse-green/10 p-2 text-foreground"/>:null}
                 {teacherPicker?.slotKey===key&&teacherPicker.content}
                 {jointPicker?.slotKey===key&&<div data-joint-context={key} className="mt-2 border-l-2 border-klasse-green pl-2" onClick={e=>e.stopPropagation()}>{jointPicker.content}</div>}
                {conflictReasons?.[key]?.length?<div className="mt-2 flex flex-wrap items-center gap-2"><p className="text-sm text-destructive">{(conflictReasons[key] ?? []).join(" · ")}</p>{(()=>{const hours=movingSlot?null:freeHours(key);return hours&&(hours.length?<select data-relocate aria-label={`Mover ${aula?.disciplina} para outra hora`} value="" disabled={busy||assignmentOpen} onChange={event=>{if(event.target.value)relocate(key,event.target.value);}} className="block min-h-11 w-full min-w-0 rounded-xl border border-klasse-green bg-card px-3 py-2 text-base text-foreground focus:ring-4 focus:ring-klasse-gold/20"><option value="">Mover para…</option>{hours.map(hour=><option key={hour} value={hour}>{hourLabel(hour)}</option>)}</select>:<p className="w-full text-sm text-muted-foreground">A turma e o professor não têm outra hora livre em comum.</p>);})()}{aula&&onPlaceJoint&&!jointLinks?.[key]?.length&&teacherBusy?.[key]?.[aula.id]?.join?<Button type="button" variant="outline" className="min-h-11" disabled={busy||assignmentOpen} onClick={()=>placeJoint(key,aula.id)}>Juntar com {teacherBusy[key][aula.id].label}</Button>:jointActions?.[key]&&onJointAction?jointCellOptions(jointActions[key]).map(({label,mode})=><Button key={label} type="button" variant="outline" disabled={busy||assignmentOpen} data-joint-slot={key} data-joint-mode={mode??"join"} onClick={()=>onJointAction(key,mode)}>{label}</Button>):<><Button type="button" variant="outline" className="min-h-11" disabled={assignmentOpen} onClick={event=>event.currentTarget.closest("[data-timetable-slot]")?.querySelector("select")?.focus()}>Trocar disciplina</Button>{onUndo&&<Button type="button" variant="outline" className="min-h-11" disabled={!canUndo||assignmentOpen} onClick={()=>{onUndo();setAnnouncement("Alteração desfeita.");}}>Desfazer</Button>}</>}</div>:null}
                {aula&&lastPlaced?.slotKey===key&&lastPlaced.aulaId===aula.id&&(timetableProgress(aula).excess||lastPlaced.replaced)?<div className="mt-2 flex flex-wrap items-center gap-2">{timetableProgress(aula).excess?<p className="text-sm text-destructive">Acima da carga prevista ({timetableProgress(aula).label}).</p>:<p className="text-sm text-muted-foreground">No lugar de {lastPlaced.replaced}.</p>}{onUndo&&<Button type="button" variant="outline" className="min-h-11" disabled={!canUndo||assignmentOpen} onClick={()=>{onUndo();setLastPlaced(null);setAnnouncement("Alteração desfeita.");}}>Desfazer</Button>}</div>:null}
              </DayDrop></React.Fragment>;
            })}
            {!movingSlot&&!selectedAula&&<>{elsewhereButton}{outsideForm()}</>}
          </div>}
          <details className="rounded-xl border border-border bg-card p-3"><summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Disciplinas e tempos programados</summary>{disciplinasLoading ? <p role="status" className="text-sm text-muted-foreground">A carregar disciplinas…</p> : disciplinasError ? <p role="alert" className="text-sm text-destructive">Não foi possível carregar disciplinas.</p> : <ul className="mt-2 divide-y divide-border">{estoque.map(aula=>{const progress=timetableProgress(aula);return <li key={aula.id} className={"flex flex-wrap items-center justify-between gap-3 py-2 text-sm "+(progress.complete&&selectedAulaId!==aula.id?"opacity-60":"")}><span className="flex min-w-0 items-center gap-2 break-words"><span aria-hidden="true" className={`size-3 shrink-0 rounded-full border-2 ${aula.cor}`}/>{aula.disciplina}</span><span className="flex shrink-0 items-center gap-2"><span className="tabular-nums text-muted-foreground">{progress.label}</span><Button type="button" variant="outline" className="min-h-11" aria-pressed={selectedAulaId===aula.id} disabled={assignmentOpen} onClick={()=>toggleSelectedAula(aula)}>{selectedAulaId===aula.id?"Largar":"Colocar"}</Button></span></li>;})}</ul>}</details>
        </div> : <div className="flex min-w-0 flex-col xl:flex-row">
        {/* SIDEBAR */}
        <div className="relative w-full min-w-0 xl:w-56 xl:shrink-0 bg-card border-b xl:border-b-0 xl:border-r border-border p-3 flex flex-col z-10">
          <div className="mb-3 space-y-2">
            <h2 title="Clique numa disciplina para a colocar nos tempos, ou arraste para o quadro" className="text-sm font-semibold text-foreground">Disciplinas <span className="font-normal text-muted-foreground">({estoque.length})</span></h2>
            <input aria-label="Pesquisar disciplinas" placeholder="Pesquisar..." value={disciplineSearch} onChange={e=>setDisciplineSearch(e.target.value)} className="min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/>
          </div>

          <div data-discipline-list className="grid grid-cols-2 lg:grid-cols-1 auto-rows-max content-start items-start gap-2 max-h-64 lg:max-h-[560px] overflow-y-auto pr-1 custom-scrollbar">
            {visibleDisciplines.map((aula) => (
              <DraggableSource key={aula.id} aula={aula} selected={selectedAulaId===aula.id} onToggle={()=>toggleSelectedAula(aula)} />
            ))}
            {disciplinasLoading ? <p role="status" className="col-span-full py-3 text-sm text-muted-foreground">A carregar disciplinas…</p> : disciplinasError ? <p role="alert" className="col-span-full py-3 text-sm text-destructive">Não foi possível carregar disciplinas.</p> : !visibleDisciplines.length && <p className="col-span-full py-3 text-sm text-muted-foreground">Nenhuma disciplina encontrada.</p>}
          </div>

          {dragSource && !jointLinks?.[dragSource]?.length && <TrashDropzone />}
        </div>

        {/* GRID */}
        <div className="min-w-0 flex-1 overflow-x-auto bg-card">
          {quadroUnavailable ? <p role="alert" className="p-4 text-sm text-destructive">Horário indisponível.</p> : (quadroLoading || disciplinasLoading) ? <p role="status" className="p-4 text-sm text-muted-foreground">A carregar horário…</p> : <div className="bg-card overflow-hidden min-w-[700px]">
            <GridHeader diasSemana={diasSemana} />
            {rowsFor(diasSemana).map(({tempo,title}) => {
              const timeDays=onEditTime&&!assignmentOpen&&tempo.tipo!=="intervalo"?diasSemana.filter(dia=>slotLookup?.[`${dia}-${tempo.id}`]&&timeEditable(`${dia}-${tempo.id}`)&&!tempo.intervalosPorDia?.[dia]):[];
              const starts=tempo.id===tempoIds[0]&&renderDayStart;
              const editTime=()=>{setActionsSlot(null);setEditingSlot(null);if(timeDays.length===1&&!starts)onEditTime?.(`${timeDays[0]}-${tempo.id}`);else setTimeRow(open=>open===tempo.id?null:tempo.id);};
              return <React.Fragment key={tempo.id}>
              {title&&<h3 data-shift-section className="border-b border-border bg-muted/40 px-3 py-2 text-sm font-semibold text-foreground">{title}</h3>}
              <GridRow
                onEditRowTime={timeDays.length?editTime:undefined} timeRowOpen={timeRow===tempo.id}
                tempo={tempo}
                diasSemana={diasSemana}
                grid={currentGrid}
                conflictSlots={conflictSlots}
                conflictReasons={conflictReasons} clashSlots={clashSlots} teacherBusy={teacherBusy} inHand={inHand} draggingNew={Boolean(activeId&&!dragSource&&aulaById.has(activeId))} draggingLesson={Boolean(dragSource&&!jointLinks?.[dragSource]?.length)} onPlaceJoint={onPlaceJoint?placeJoint:undefined}
                relocation={relocation} onRelocate={(key:string)=>{if(actionsSlot)relocate(actionsSlot,key);}}
                jointActions={jointActions}
                jointPicker={jointPicker} jointLinks={jointLinks}
                jointDraftFeedbackSlot={jointDraftFeedbackSlot}
                onJointAction={busy||assignmentOpen?undefined:onJointAction}
                getAulaById={getAulaById}
                aulas={estoque}
                slotLookup={slotLookup}
                slotAllowsAula={slotAllowsAula}
                windowTargets={windowTargets}
                onSelectSlot={handleSelectSlot}
                editingSlot={editingSlot} entrySeed={entrySeed} onLeaveEntry={leaveEntry}
                setEditingSlot={setEditingSlot}
                onAssignProfessor={busy||assignmentOpen ? undefined : (onRequestProfessor??onAssignProfessor)} canReplaceProfessor={canReplaceProfessor}
                teacherPicker={teacherPicker} assignmentOpen={assignmentOpen}
                setAssigningProfessor={requestProfessor}
                effectiveTurmaSala={effectiveTurmaSala}
                salas={salas}
                selectedAula={selectedAula}
                onPlaceAt={placeAt}
                movingSlot={movingSlot} onStartMove={startMove} onFinishMove={finishMove} onEditTime={onEditTime} renderTimeEdit={renderTimeEdit} renderBreak={renderBreak}
                onCellKeyDown={handleCellKeyDown}
                lastPlaced={lastPlaced}
                onUndo={onUndo}
                canUndo={canUndo}
                onUndoDone={()=>{setLastPlaced(null);setAnnouncement("Alteração desfeita.");}}
                actionsSlot={actionsSlot} onToggleActions={(key:string)=>{setEditingSlot(null);setActionsSlot(open=>open===key?null:key);}} canFinishMove={canFinishMove}
              />
              {timeRow===tempo.id&&timeDays.length>0&&<TimeRowDays days={timeDays} rangeOf={dia=>horaSimples(tempo.horariosPorDia?.[dia])||horaSimples(tempo.labelDefault)} renderStart={starts||undefined} disabled={busy}
                onChoose={dia=>{setTimeRow(null);onEditTime?.(`${dia}-${tempo.id}`);}} onClose={()=>setTimeRow(null)}/>}
              {(()=>{
                const dia=diasSemana.find(item=>actionsSlot===`${item}-${tempo.id}`);
                const aula=dia&&actionsSlot&&!assignmentOpen&&!movingSlot?aulaById.get(currentGrid[actionsSlot]??""):undefined;
                if(!dia||!actionsSlot||!aula)return null;
                const close=(action:()=>void)=>()=>{setActionsSlot(null);action();};
                return <LessonActions conflict={conflictReasons[actionsSlot]} hint={relocation?(relocation.length?"Escolha outra hora no quadro.":"A turma e o professor não têm outra hora livre em comum."):undefined} jointWith={jointLinks?.[actionsSlot]} onEditJoint={manageJoint(actionsSlot,"edit")} onSeparateJoint={manageJoint(actionsSlot,"separate")} onJoin={manageJoint(actionsSlot,"join")} aula={aula} dia={dia} range={tempo.horariosPorDia?.[dia]||tempo.labelDefault} disabled={busy}
                  onMove={()=>startMove(actionsSlot)} onChangeSubject={close(()=>setEditingSlot(actionsSlot))}
                  onChangeTeacher={aula.professorId&&canReplaceProfessor&&(onRequestProfessor||onAssignProfessor)?close(()=>requestProfessor(aula,actionsSlot)):undefined}
                  onEditTime={onEditTime&&timeEditable(actionsSlot)?close(()=>onEditTime(actionsSlot)):undefined}
                  onRemove={()=>{clearAt(actionsSlot);focusSlot(actionsSlot);}} onClose={()=>{setActionsSlot(null);focusSlot(actionsSlot);}}/>;
              })()}
              </React.Fragment>;
            })}
          </div>}
        </div>

        </div>}
        {!externalActions&&<TimetableEditorActions onGenerate={onAutoCompletar} generating={autoCompleting} onSave={onSalvar?()=>onSalvar(currentGrid):undefined} onPublish={onPublicar?()=>onPublicar(currentGrid):undefined} canPublish={canPublicar} publishDisabledReason={publishDisabledReason} publishing={publishing} busy={busy}/>}
        <DragOverlay>{overlayItem}</DragOverlay>
      </fieldset>

      {batchPreview && (
        <Dialog open onOpenChange={(open) => { if (!open) setBatchPreview(null); }}>
          <DialogContent className="rounded-xl border-border bg-card">
            <DialogHeader>
              <DialogTitle>{batchPreview.kind === "repeat" ? `Repetir ${effectiveBatchDay} nos outros dias` : `Colocar ${selectedAula?.disciplina ?? "disciplina"}`}</DialogTitle>
              <DialogDescription>Só tempos livres são preenchidos; nenhum tempo ocupado é substituído. Pode desfazer depois com Ctrl+Z.</DialogDescription>
            </DialogHeader>
            <ul className="max-h-64 space-y-1 overflow-y-auto text-sm">
              {batchPreview.plan.changes.map((change) => <li key={change.slotKey} className="flex flex-wrap justify-between gap-2"><span>{hourLabel(change.slotKey)}</span>{batchPreview.kind === "repeat" && <span className="font-medium">{aulaById.get(change.aulaId)?.disciplina ?? change.aulaId}</span>}</li>)}
            </ul>
            {batchPreview.kind === "fill" && selectedAula && <p className="text-sm text-muted-foreground">{selectedAula.disciplina} ficará com {timetableProgress({ ...selectedAula, temposAlocados: selectedAula.temposAlocados + batchPreview.plan.changes.length }).label}.</p>}
            <DialogFooter>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setBatchPreview(null)}>Cancelar</Button>
              <Button type="button" tone="gold" className="min-h-11" disabled={busy || assignmentOpen} onClick={applyBatch}>Aplicar {batchPreview.plan.changes.length} tempo(s)</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {assigningProfessor && (
        <AssignProfessorModal
          aula={assigningProfessor}
          professores={professores || []}
          onClose={() => setAssigningProfessor(null)}
          onAssign={async (professorId) => {
            if (!onAssignProfessor) return;
            if (await onAssignProfessor(assigningProfessor, professorId) !== false) setAssigningProfessor(null);
          }}
        />
      )}
      {assigningTurmaSala && (
        <AssignTurmaSalaModal
          salas={salas || []}
          onClose={() => setAssigningTurmaSala(false)}
          onAssign={async (salaId) => {
            if (!onAssignTurmaSala) return;
            if (await onAssignTurmaSala(salaId) !== false) setAssigningTurmaSala(false);
          }}
        />
      )}
    </DndContext>
    {busyNotice&&<AnchoredPanel key={busyNotice.slotKey} slotKey={busyNotice.slotKey} onDismiss={()=>setBusyNotice(null)} data-teacher-notice className="px-3 py-2.5">
      <p className="font-semibold leading-tight break-words">{busyNotice.title}</p><p className="mt-0.5 text-muted-foreground">{busyNotice.when}</p>
    </AnchoredPanel>}
    {jointBlockedSlot&&!assignmentOpen&&jointLinks?.[jointBlockedSlot]?.length?<div data-joint-blocked={jointBlockedSlot} className="sticky bottom-24 z-20 mx-auto flex w-fit max-w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-border bg-card px-5 py-2 text-sm text-foreground shadow-md">
      <p className="min-w-0 break-words"><strong>{aulaById.get(currentGrid[jointBlockedSlot]??"")?.disciplina}</strong> · {jointBlockedText(jointLinks[jointBlockedSlot])}</p>
      {manageJoint(jointBlockedSlot,"edit")&&<button type="button" disabled={busy} onClick={manageJoint(jointBlockedSlot,"edit")} className="min-h-11 rounded-xl px-2 font-semibold text-klasse-green disabled:opacity-50">Editar em todas</button>}
      {manageJoint(jointBlockedSlot,"separate")&&<button type="button" disabled={busy} onClick={manageJoint(jointBlockedSlot,"separate")} className="min-h-11 rounded-xl px-2 disabled:opacity-50">Separar esta turma</button>}
      <button type="button" onClick={()=>setJointBlockedSlot(null)} className="min-h-11 rounded-xl px-2 text-muted-foreground">Fechar</button>
    </div>:null}
    {change&&<div data-timetable-change className="sticky bottom-24 z-20 mx-auto flex w-fit max-w-full items-center gap-4 rounded-xl border border-border bg-card px-5 py-1.5 text-sm text-foreground shadow-md">
      <span className="min-w-0 break-words">{change.text}</span>
      {onUndo&&<button type="button" disabled={!canUndo||busy||assignmentOpen} onClick={()=>{onUndo();setChange(null);setLastPlaced(null);setAnnouncement("Alteração desfeita.");}} className="min-h-11 shrink-0 rounded-xl px-2 font-semibold text-klasse-green disabled:opacity-50">Desfazer</button>}
    </div>}
    </div>
  );
}

// --- OPTIMIZED SUB-COMPONENTS ---

// Acções da aula escolhida, numa só faixa por baixo da linha: a semana mostra
// aulas, não botões repetidos em cada célula.
export type OutsideTime = { day: number; start: string; end: string };
const outsideDays = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
/** A duração habitual das aulas desta turma, para sugerir o fim. */
const usualDuration = (tempos: readonly SchedulerSlot[]) => {
  const range = tempos.filter((tempo) => !tempo.seccao).flatMap((tempo) => Object.entries(tempo.horariosPorDia ?? {}).filter(([dia]) => !tempo.intervalosPorDia?.[dia]).map(([, value]) => value))[0];
  const [start, end] = range?.split("–") ?? [];
  return start && end && minutesOf(end) > minutesOf(start) ? minutesOf(end) - minutesOf(start) : 45;
};
function OutsideTimeForm({ initialDay, duration, aulas, disabled, onPlace }: { initialDay: string; duration: number; aulas?: readonly SchedulerAula[]; disabled: boolean; onPlace: (aulaId: string, time: OutsideTime) => Promise<string | null> }) {
  const [aulaId, setAulaId] = useState("");
  const [day, setDay] = useState(Math.max(0, outsideDays.indexOf(initialDay)) + 1);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [error, setError] = useState<string | null>(null);
  const length = start && end ? minutesOf(end) - minutesOf(start) : 0;
  const ready = !disabled && length > 0 && length <= 240 && (!aulas || aulaId);
  const field = "mt-1 block min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base text-foreground sm:text-sm focus:ring-4 focus:ring-klasse-gold/20";
  const changeStart = (value: string) => {
    setStart(value); setError(null);
    const finish = value ? minutesOf(value) + duration : 0;
    if (value && finish < 1440) setEnd(`${String(Math.floor(finish / 60)).padStart(2, "0")}:${String(finish % 60).padStart(2, "0")}`);
  };
  return <form data-outside-time aria-label="Aula fora do horário" className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm"
    onSubmit={(event) => { event.preventDefault(); if (ready) { setError(null); void onPlace(aulaId, { day, start, end }).then((problem) => { setError(problem); if (!problem) { setStart(""); setEnd(""); } }); } }}>
    {aulas && <label className="w-full sm:w-56">Disciplina<select className={field} value={aulaId} disabled={disabled} onChange={(event) => setAulaId(event.target.value)}><option value="">Seleccione</option>{aulas.map((aula) => <option key={aula.id} value={aula.id}>{aula.disciplina}</option>)}</select></label>}
    <label className="w-full sm:w-36">Dia<select className={field} value={day} disabled={disabled} onChange={(event) => { setDay(Number(event.target.value)); setError(null); }}>{outsideDays.map((label, index) => <option key={label} value={index + 1}>{label}</option>)}</select></label>
    <label className="min-w-0 flex-1 sm:flex-none">Início<input className={field} type="time" value={start} disabled={disabled} onChange={(event) => changeStart(event.target.value)}/></label>
    <label className="min-w-0 flex-1 sm:flex-none">Fim<input className={field} type="time" value={end} disabled={disabled} onChange={(event) => { setEnd(event.target.value); setError(null); }}/></label>
    <Button type="submit" variant="outline" className="min-h-11 w-full sm:w-auto" disabled={!ready}>Colocar</Button>
    {(error || length > 240) && <p role="alert" className="w-full text-sm text-destructive">{error ?? "Uma aula pode ter até 4 horas."}</p>}
  </form>;
}
/** Uma turma por linha, para se ler de relance. */
const JointNames=({names,className}:{names:readonly string[];className:string})=><div data-joint-names className={"text-xs font-medium break-words "+className}><p>Aula conjunta</p><ul>{names.map((name,index)=><li key={index}>{name}</li>)}</ul></div>;
const jointBlockedText=(names:readonly string[])=>`Aula conjunta com ${names.join(" + ")}`;
function LessonActions({conflict,hint,jointWith,onEditJoint,onSeparateJoint,onJoin,aula,dia,range,disabled,onMove,onChangeSubject,onChangeTeacher,onEditTime,onRemove,onClose}:{
  conflict?:readonly string[];hint?:string;jointWith?:readonly string[];onEditJoint?:()=>void;onSeparateJoint?:()=>void;onJoin?:()=>void;
  aula:SchedulerAula;dia:string;range:string;disabled:boolean;onMove:()=>void;onChangeSubject:()=>void;
  onChangeTeacher?:()=>void;onEditTime?:()=>void;onRemove:()=>void;onClose:()=>void;
}){
  const ref=React.useRef<HTMLDivElement>(null);
  const actions=React.useRef<HTMLDivElement>(null);
  useEffect(()=>{Array.from(actions.current?.querySelectorAll("button")??[]).find(button=>button.offsetParent)?.focus({preventScroll:true});ref.current?.scrollIntoView?.({block:"nearest"});},[aula.id,dia,range]);
  const quiet="min-h-11 px-3";
  return <div ref={ref} role="group" data-lesson-actions aria-label={`Acções: ${aula.disciplina}, ${dia}, ${range}`} className="border-b border-border bg-muted/30 px-5 py-4 text-sm">
    <div className="flex items-center justify-between gap-4">
      <p className="min-w-0 break-words"><strong>{aula.disciplina}</strong><span className="ml-3 text-muted-foreground">{dia} · {range}{jointWith?.length?` · com ${jointWith.join(" + ")}`:""}</span></p>
      <Button type="button" variant="ghost" aria-label="Fechar acções" title="Fechar" className="min-h-11 min-w-11 px-0 text-muted-foreground" onClick={onClose}><X size={16} aria-hidden="true"/></Button>
    </div>
    {conflict?.length?<p data-lesson-conflict className="break-words text-destructive">{conflict.join(" · ")}</p>:null}
    {hint?<p data-lesson-hint className="mt-1 break-words text-muted-foreground">{hint}</p>:null}
    <div ref={actions} className="-ml-3 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
      {jointWith?.length?<>
        {onEditJoint&&<Button type="button" variant="ghost" className={quiet} disabled={disabled} onClick={onEditJoint}>Editar em todas as turmas</Button>}
        {onSeparateJoint&&<Button type="button" variant="ghost" className={quiet} disabled={disabled} onClick={onSeparateJoint}>Separar esta turma</Button>}
      </>:<>
        {/* Com rato, arrastar já move e troca. */}
        <Button type="button" variant="ghost" className={quiet+" [@media(hover:hover)]:hidden"} disabled={disabled} onClick={onMove}>Mover aula</Button>
        <Button type="button" variant="ghost" className={quiet} disabled={disabled} onClick={onChangeSubject}>Trocar disciplina</Button>
      </>}
      {onChangeTeacher&&<Button type="button" variant="ghost" className={quiet} disabled={disabled} onClick={onChangeTeacher}>Trocar professor</Button>}
      {onEditTime&&<Button type="button" variant="ghost" className={quiet} disabled={disabled} onClick={onEditTime} aria-label={`Editar tempo: ${dia}, ${range}`}>Editar tempo</Button>}
      {onJoin&&<Button type="button" variant="ghost" className={quiet} disabled={disabled} onClick={onJoin}>Juntar com outra turma</Button>}
      {!jointWith?.length&&<Button type="button" variant="ghost" className={quiet+" text-destructive"} disabled={disabled} onClick={onRemove}>Retirar</Button>}
    </div>
  </div>;
}

// Alterar horas: abre da barra lateral e pergunta só o dia.
function TimeRowDays({days,rangeOf,renderStart,disabled,onChoose,onClose}:{days:string[];rangeOf:(day:string)=>string;renderStart?:(day:string)=>React.ReactNode;disabled:boolean;onChoose:(day:string)=>void;onClose:()=>void}){
  return <div role="group" data-time-days aria-label="Alterar horas" onKeyDown={event=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();onClose();}}} className="border-b border-border bg-muted/30 px-5 py-3 text-sm">
    <div className="flex items-center justify-between gap-4"><strong>Alterar horas de que dia?</strong><Button type="button" variant="ghost" aria-label="Fechar horas" title="Fechar" className="min-h-11 min-w-11 px-0 text-muted-foreground" onClick={onClose}><X size={16} aria-hidden="true"/></Button></div>
    <div className="-ml-3 flex flex-wrap items-start gap-x-4 gap-y-1">{days.map((day,index)=><div key={day} className="min-w-0">
      <Button type="button" variant="ghost" autoFocus={index===0} className="min-h-11 px-3 tabular-nums" disabled={disabled} aria-label={`Editar tempo: ${day}, ${rangeOf(day)}`} onClick={()=>onChoose(day)}>{day}<span className="ml-2 text-muted-foreground">{rangeOf(day)}</span></Button>
      {renderStart&&<div className="px-3">{renderStart(day)}</div>}
    </div>)}</div>
  </div>;
}

export function TimetableEditorActions({onGenerate,onSave,onPublish,busy=false,generating=false,publishing=false,published=false,onViewPublished,canSave=true,canPublish=false,publishLabel="Publicar horário",publishDisabledReason}:{onGenerate?:()=>void;onSave?:()=>void;onPublish?:()=>void;busy?:boolean;generating?:boolean;publishing?:boolean;published?:boolean;onViewPublished?:()=>void;canSave?:boolean;canPublish?:boolean;publishLabel?:string;publishDisabledReason?:string}) {
  return <div className="grid w-full grid-cols-2 items-center gap-2 sm:flex sm:w-auto sm:flex-wrap">
    {onGenerate&&<Button type="button" variant="outline" className="min-h-11 whitespace-normal" disabled={busy||generating||publishing} onClick={onGenerate}><Wand2 size={16}/>{generating?"A gerar…":"Gerar horário"}</Button>}
    {onPublish&&<Button type="button" tone="gold" className="min-h-11 whitespace-normal lg:w-48" aria-busy={publishing} disabled={busy||generating||publishing||!canPublish} title={!canPublish?publishDisabledReason:undefined} onClick={onPublish}>
      <Check size={16} aria-hidden="true" className={publishing?"lg:hidden":undefined}/>
      {publishing&&<span aria-hidden="true" className="hidden size-4 shrink-0 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin lg:inline-block"/>}
      <span className="lg:hidden">{publishing?"A publicar…":publishLabel}</span>
      <span className="hidden lg:inline">{publishing?"A publicar…":published?"Horário publicado":publishLabel}</span>
    </Button>}
    {onPublish&&<span role="status" className="hidden lg:sr-only lg:block">{publishing?"A publicar horário.":published?"Horário publicado.":""}</span>}
    {onViewPublished&&<Button type="button" variant="ghost" className={"hidden min-h-11 lg:inline-flex"+(published&&!publishing?"":" invisible")} disabled={!published||publishing} onClick={onViewPublished}>Ver publicação</Button>}
    {onSave&&<Button type="button" variant="ghost" className="col-span-2 min-h-11 whitespace-normal text-muted-foreground sm:order-first" disabled={busy||generating||publishing||!canSave} onClick={onSave}><Save size={16}/>Guardar rascunho</Button>}
  </div>;
}

const GridHeader = React.memo(({ diasSemana }: { diasSemana: string[] }) => (
  <div className="grid border-b border-border bg-muted/40" style={{gridTemplateColumns:`5rem repeat(${diasSemana.length},minmax(0,1fr))`}}>
    <div className="p-3 border-r border-border text-xs font-bold text-muted-foreground uppercase tracking-widest text-center flex items-center justify-center">
      Horário
    </div>
    {diasSemana.map((dia) => (
      <div key={dia} className="p-2 text-sm font-semibold text-foreground text-center border-r border-border last:border-r-0">
        {dia}
      </div>
    ))}
  </div>
));
GridHeader.displayName = "GridHeader";

const GridRow = React.memo(({
  tempo,
  diasSemana,
  grid,
  conflictSlots,
  conflictReasons, clashSlots, teacherBusy, inHand, draggingNew, draggingLesson, relocation, onRelocate, onEditRowTime, timeRowOpen, onPlaceJoint,
  jointActions,
  jointPicker, jointLinks,
  jointDraftFeedbackSlot,
  onJointAction,
  getAulaById,
  aulas,
  slotLookup,
  slotAllowsAula,
  windowTargets,
  onSelectSlot,
  editingSlot, entrySeed, onLeaveEntry,
  setEditingSlot,
  onAssignProfessor,
  canReplaceProfessor,
  setAssigningProfessor,
  teacherPicker, assignmentOpen,
  effectiveTurmaSala,
  salas,
  selectedAula,
  onPlaceAt,
  movingSlot,onStartMove,onFinishMove,onEditTime,renderTimeEdit,renderBreak,
  onCellKeyDown,
  lastPlaced,
  onUndo,
  canUndo,
  onUndoDone,
  actionsSlot, onToggleActions, canFinishMove,
}: any) => {
  const commonRange = commonTimetableRange(tempo, diasSemana);
  const [start, end] = commonRange.split("–");
  const horarios = tempo.horariosPorDia || {};

  return (
    <div className={"grid border-b border-border last:border-b-0 "+(tempo.tipo === "intervalo" ? "min-h-10" : "min-h-[72px]")} style={{gridTemplateColumns:`5rem repeat(${diasSemana.length},minmax(0,1fr))`}}>
      <div className="p-2 border-r border-border bg-muted/30 flex flex-col justify-center items-center text-xs">
        {onEditRowTime
          ? <button type="button" aria-expanded={Boolean(timeRowOpen)} aria-label={`Alterar horas: ${commonRange}`} title="Alterar horas" onClick={onEditRowTime} className="flex min-h-11 w-full flex-1 flex-col items-center justify-center rounded-xl tabular-nums hover:bg-muted"><span className="mb-1 font-bold text-foreground">{start || "—"}</span><span className="text-muted-foreground">{end || ""}</span></button>
          : <><span className="mb-1 font-bold tabular-nums text-foreground">{start || "—"}</span><span className="tabular-nums text-muted-foreground">{end || ""}</span></>}
        {tempo.tipo === "intervalo" && (
          <span className="mt-2 px-2 py-0.5 bg-amber-100 text-amber-700 rounded-full font-bold text-xs uppercase tracking-wide">
            Intervalo
          </span>
        )}
      </div>

      {tempo.tipo === "intervalo" && !tempo.intervalosPorDia ? (
        <div className="bg-muted/40 flex items-center justify-center" style={{gridColumn:`span ${diasSemana.length}`}}>
          <span className="text-xs font-medium text-muted-foreground">
            Recreio
          </span>
        </div>
      ) : (
        diasSemana.map((dia: string) => tempo.intervalosPorDia?.[dia] ? (
          <div key={`${dia}-${tempo.id}`} className="flex items-center border-r border-border bg-muted/40 px-1 text-xs text-muted-foreground">
            {renderBreak?.(`${dia}-${tempo.id}`,dia,horarios[dia]??tempo.labelDefault,horaSimples(horarios[dia]??tempo.labelDefault)===commonRange)??`Intervalo${horarios[dia]?" · "+horarios[dia]:""}`}
          </div>
        ) : (
          <GridCell
            key={`${dia}-${tempo.id}`}
            dia={dia}
            tempoId={tempo.id}
            horarioDia={horarios[dia] || tempo.labelDefault}
            showTime={Boolean(horarios[dia]) && horaSimples(horarios[dia]) !== commonRange}
            aulaId={grid[`${dia}-${tempo.id}`]}
            hasConflict={Boolean(conflictSlots?.[`${dia}-${tempo.id}`])}
            conflictReason={conflictReasons?.[`${dia}-${tempo.id}`]} teacherClash={clashSlots?.has(`${dia}-${tempo.id}`)} teacherBusy={teacherBusy?.[`${dia}-${tempo.id}`]} inHand={inHand} draggingNew={draggingNew} draggingLesson={draggingLesson} onPlaceJoint={onPlaceJoint}
            relocateHere={relocation?.includes(`${dia}-${tempo.id}`)} onRelocate={onRelocate}
            jointAction={jointActions?.[`${dia}-${tempo.id}`]}
             jointLinks={jointLinks?.[`${dia}-${tempo.id}`]} jointActive={jointPicker?.slotKey===`${dia}-${tempo.id}`}
            jointDraftFeedback={jointDraftFeedbackSlot===`${dia}-${tempo.id}`}
            onJointAction={onJointAction}
            getAulaById={getAulaById}
            aulas={aulas}
            slotAllowsAula={slotAllowsAula}
            slotAvailable={Boolean(slotLookup?.[`${dia}-${tempo.id}`])}
            windowTarget={windowTargets?.has(`${dia}-${tempo.id}`)}
            windowRestricted={Boolean(windowTargets)}
            onSelectSlot={onSelectSlot}
            editingSlot={editingSlot} entrySeed={entrySeed} onLeaveEntry={onLeaveEntry}
            setEditingSlot={setEditingSlot}
            onAssignProfessor={onAssignProfessor}
            setAssigningProfessor={setAssigningProfessor}
            teacherPicker={teacherPicker} assignmentOpen={assignmentOpen}
            effectiveTurmaSala={effectiveTurmaSala}
            salas={salas}
            selectedAula={selectedAula}
            onPlaceAt={onPlaceAt}
            movingSlot={movingSlot} onStartMove={onStartMove} onFinishMove={onFinishMove} onEditTime={onEditTime} renderTimeEdit={renderTimeEdit}
            onCellKeyDown={onCellKeyDown}
            lastPlaced={lastPlaced}
            onUndo={onUndo}
            canUndo={canUndo}
            onUndoDone={onUndoDone}
            actionsOpen={actionsSlot===`${dia}-${tempo.id}`} onToggleActions={onToggleActions} canFinishMove={canFinishMove}
          />
        ))
      )}
      {jointPicker&&diasSemana.some((dia:string)=>jointPicker.slotKey===dia+"-"+tempo.id)&&<div data-joint-context={jointPicker.slotKey} className="col-span-full border-l-4 border-klasse-green bg-card p-3" onClick={e=>e.stopPropagation()}>{jointPicker.content}</div>}
    </div>
  );
});
GridRow.displayName = "GridRow";

const GridCell = React.memo(({
  dia,
  tempoId,
  horarioDia,
  showTime,
  aulaId,
  hasConflict,
  conflictReason, teacherClash, teacherBusy, inHand, draggingNew, draggingLesson, onPlaceJoint, relocateHere, onRelocate,
  jointAction,
  jointLinks, jointActive,
  jointDraftFeedback,
  onJointAction,
  getAulaById,
  aulas,
  slotAllowsAula,
  slotAvailable,
  windowTarget,
  windowRestricted,
  onSelectSlot,
  editingSlot, entrySeed, onLeaveEntry,
  setEditingSlot,
  onAssignProfessor,
  canReplaceProfessor,
  setAssigningProfessor,
  teacherPicker, assignmentOpen,
  effectiveTurmaSala,
  salas,
  selectedAula,
  onPlaceAt,
  movingSlot,onStartMove,onFinishMove,onEditTime,renderTimeEdit,
  onCellKeyDown,
  lastPlaced,
  onUndo,
  canUndo,
  onUndoDone,
  actionsOpen, onToggleActions, canFinishMove
}: any) => {
  const slotId = `${dia}-${tempoId}`;
  const aula = aulaId ? getAulaById(aulaId) : null;
  if (!slotAvailable) return <div className="border-r border-border bg-muted/40 p-2"><span className="sr-only">Sem tempo</span></div>;

  const progress = aula ? timetableProgress(aula) : null;
  const canPlace = Boolean((selectedAula || draggingNew) && (!windowRestricted || windowTarget));
  const offersPlace = canPlace || Boolean(draggingLesson && (!windowRestricted || windowTarget));
  const handBusy: TeacherBusy | undefined = inHand && movingSlot?.key !== slotId && inHand !== aulaId ? teacherBusy?.[inHand] : undefined;
  const joinHere = Boolean(handBusy?.join && onPlaceJoint && !aula && !movingSlot && canPlace);
  const joinPlaced = Boolean(aulaId && hasConflict && onPlaceJoint && !jointLinks?.length && teacherBusy?.[aulaId]?.join);
  const writing = editingSlot === slotId && !assignmentOpen;
  return (
    <DroppableSlot id={slotId} dimmed={Boolean(handBusy && !joinHere)} jointActive={jointActive} hasConflict={hasConflict} isFilled={!!aula} windowTarget={windowTarget}
      label={`${dia}, ${horarioDia}: ${aula ? aula.disciplina : "tempo livre"}${selectedAula && (!windowRestricted || windowTarget) ? `. Enter coloca ${selectedAula.disciplina}` : ""}${teacherClash ? `. ${conflictReason[0]}` : ""}`}
      onKeyDown={(event: React.KeyboardEvent<HTMLElement>) => onCellKeyDown?.(event, slotId)}
      onClick={(event: React.MouseEvent<HTMLElement>) => { if (!(event.target as HTMLElement).closest("button, select, input, textarea, a")) {if(movingSlot)onFinishMove(slotId);else if(relocateHere)onRelocate(slotId);else if(selectedAula)onPlaceAt?.(slotId);else if(aula&&!assignmentOpen)onToggleActions?.(slotId);} }}>
      {renderTimeEdit?.(slotId)}
      {!aula && showTime && <p className="px-1 text-xs text-muted-foreground">{horarioDia}</p>}
      {aula && !writing ? (
        <div className={"relative flex min-h-21 min-w-0 flex-none rounded-xl "+(actionsOpen||movingSlot?.key===slotId?"ring-2 ring-klasse-gold":movingSlot&&canFinishMove?.(slotId)?"ring-1 ring-klasse-green/60":movingSlot?"opacity-50":"")}>
        <DraggableGridItem slotId={slotId} aula={aula}>
          <AulaCard
            aula={aula}
            hasConflict={hasConflict}
            conflictReason={conflictReason}
            horarioDia={showTime ? horarioDia : undefined}
            onAssignProfessor={onAssignProfessor}
            setAssigningProfessor={(subject:SchedulerAula)=>setAssigningProfessor(subject,slotId)}
          />
        </DraggableGridItem>
        {movingSlot
          ? canFinishMove?.(slotId)&&<button type="button" disabled={assignmentOpen} onClick={()=>onFinishMove(slotId)} aria-label={`Trocar aqui: ${dia}, ${horarioDia}`} title="Trocar aqui" className="absolute bottom-0 right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl text-klasse-green hover:bg-card/60"><ArrowLeftRight size={16} aria-hidden="true"/></button>
          : <button type="button" disabled={assignmentOpen} aria-expanded={Boolean(actionsOpen)} data-joint-slot={jointAction?slotId:undefined} onClick={()=>onToggleActions?.(slotId)} aria-label={`Acções da aula: ${aula.disciplina}, ${dia}, ${horarioDia}`} title="Acções da aula" className="absolute bottom-0 right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl text-muted-foreground hover:bg-card/60 hover:text-foreground"><Ellipsis size={16} aria-hidden="true"/></button>}
        </div>
      ) : null}
      {aula && jointLinks?.length>0 && <JointNames names={jointLinks} className="mt-2 px-1 text-klasse-green"/>}
      {aula && jointDraftFeedback && <p role="status" className="hidden px-2 pt-1 text-xs text-muted-foreground lg:block">Aula conjunta preparada. Publique o horário.</p>}
      {hasConflict && conflictReason?.length && (!teacherClash || joinPlaced) ? <div className="px-1">{!teacherClash && <p className="text-sm text-destructive break-words">{conflictReason.join(" · ")}</p>}<div className="flex flex-wrap gap-1">{joinPlaced?<button type="button" disabled={assignmentOpen} className="min-h-11 rounded-xl px-2 text-left text-sm font-medium text-klasse-green" onClick={()=>onPlaceJoint(slotId,aulaId)}>Juntar com {teacherBusy[aulaId].label}</button>:jointAction&&onJointAction?jointCellOptions(jointAction).map(({label,mode})=><button key={label} type="button" disabled={assignmentOpen} className="min-h-11 rounded-xl px-2 text-sm font-medium text-klasse-green" data-joint-slot={slotId} data-joint-mode={mode??"join"} onClick={()=>onJointAction(slotId,mode)}>{label}</button>):<><button type="button" disabled={assignmentOpen} onClick={() => setEditingSlot(slotId)} className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">Trocar disciplina</button>{onUndo && <button type="button" disabled={!canUndo || assignmentOpen} onClick={() => { onUndo(); onUndoDone?.(); }} className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">Desfazer</button>}</>}</div></div> : null}
      {aula && lastPlaced?.slotKey === slotId && lastPlaced.aulaId === aulaId && (progress?.excess || lastPlaced.replaced) ? <div data-placed-note className="px-1">{progress?.excess ? <p className="text-sm text-destructive break-words">Acima da carga prevista ({progress.label}).</p> : <p className="mt-1 text-xs text-muted-foreground break-words">No lugar de {lastPlaced.replaced}.</p>}{onUndo && <button type="button" disabled={!canUndo || assignmentOpen} onClick={() => { onUndo(); onUndoDone?.(); }} className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">Desfazer</button>}</div> : null}
      {teacherPicker?.slotKey===slotId&&<AnchoredPanel key="professor" data-teacher-picker>{teacherPicker.content}</AnchoredPanel>}
      {writing ? <SubjectEntry label={`${dia}, ${horarioDia}: disciplina`} seed={entrySeed ?? ""}
        subjects={(aulas as SchedulerAula[]).filter((item) => !slotAllowsAula || slotAllowsAula(slotId, item.id))}
        busy={teacherBusy} canJoin={Boolean(onPlaceJoint && !aula)}
        onChoose={(id, next) => { let move: "down" | "right" | "stay" = next; if (!aula && onPlaceJoint && teacherBusy?.[id]?.join) onPlaceJoint(slotId, id); else if (onSelectSlot(slotId, id) === false) move = "stay"; onLeaveEntry(slotId, move); }}
        onLeave={(move) => onLeaveEntry(slotId, move)} onClose={() => setEditingSlot(null)}/> : aula ? null : joinHere ? <button type="button" disabled={assignmentOpen} onClick={()=>onPlaceJoint(slotId,inHand)} className="flex min-h-12 w-full flex-1 items-center justify-center rounded-xl border border-klasse-green bg-klasse-green/5 px-3 py-2 text-sm font-medium text-klasse-green">Juntar com {handBusy!.label}</button>
        : handBusy ? <span data-teacher-busy className="sr-only">Professor ocupado</span> : relocateHere ? <button type="button" onClick={()=>onRelocate(slotId)} aria-label={`Mover aqui: ${dia}, ${horarioDia}`} className="flex min-h-12 w-full flex-1 items-center justify-center rounded-xl border-2 border-dashed border-klasse-green px-2 py-2 text-sm font-medium text-klasse-green">Mover aqui</button> : movingSlot ? canFinishMove?.(slotId)&&<button type="button" disabled={assignmentOpen} onClick={()=>onFinishMove(slotId)} className="flex min-h-12 w-full flex-1 items-center justify-center rounded-xl border-2 border-dashed border-klasse-green px-2 py-2 text-sm font-medium text-klasse-green">Mover aqui</button> : <button type="button" disabled={assignmentOpen} onClick={()=>canPlace&&selectedAula?onPlaceAt?.(slotId):setEditingSlot(slotId)} aria-label={canPlace&&selectedAula?`Colocar ${selectedAula.disciplina}: ${dia}, ${horarioDia}`:`Adicionar disciplina: ${dia}, ${horarioDia}`} className={"flex min-h-12 w-full flex-1 items-center justify-center gap-1 rounded-xl border border-dashed border-border px-2 py-2 text-sm text-muted-foreground hover:border-klasse-gold hover:text-foreground"+(offersPlace?"":" [@media(hover:hover)]:not-group-hover/slot:not-group-focus-within/slot:opacity-0")}><Plus size={14}/> {offersPlace?"Colocar aqui":"Adicionar"}</button>}
    </DroppableSlot>
  );
});
GridCell.displayName = "GridCell";

const AulaCard = React.memo(({
  aula,
  hasConflict,
  conflictReason,
  horarioDia,
  onAssignProfessor,
  setAssigningProfessor,
}: any) => {
  return (
    <div className={`
      group h-full w-full rounded-xl px-3 py-2.5 border border-l-4 text-foreground
      flex flex-col justify-between cursor-grab active:cursor-grabbing hover:brightness-95 transition-all
      ${aula.cor}
    `}>
      <div className="flex justify-between items-start">
        <span lang="pt" className="min-w-0 font-semibold text-sm leading-tight hyphens-auto [overflow-wrap:anywhere]">{aula.disciplina}</span>
        {(hasConflict || aula.conflito) && (
          <AlertOctagon className="h-4 w-4 shrink-0 text-destructive" aria-label="Conflito" />
        )}
      </div>
      <div className="space-y-1 pr-9">
        {horarioDia && <div className="text-xs text-muted-foreground">{horarioDia}</div>}
        {aula.professorId ? (
          <div className="text-xs font-medium opacity-80 truncate leading-tight" title={aula.professor}>
            {aula.professor}
          </div>
        ) : null}
        {!aula.professorId && onAssignProfessor ? (
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              setAssigningProfessor(aula);
            }}
            className="inline-flex min-h-11 items-center text-left text-sm font-semibold underline text-foreground"
          >
            Atribuir professor
          </button>
        ) : null}

      </div>
    </div>
  );
});
AulaCard.displayName = "AulaCard";

// --- DnD & MODAL COMPONENTS ---

const DraggableSource = React.memo(({ aula, selected = false, onToggle }: { aula: SchedulerAula; selected?: boolean; onToggle?: () => void }) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `source-${aula.id}`,
    data: { baseId: aula.id },
  });
  const progress = timetableProgress(aula);

  return (
    <div ref={setNodeRef} {...listeners} {...attributes}
      aria-pressed={selected}
      aria-label={`${aula.disciplina}, ${progress.label}. ${selected ? "Na mão: clique nos tempos para colocar, Esc larga." : "Enter ou clique para pegar e colocar nos tempos; também pode arrastar."}`}
      title={selected ? "Na mão — clique nos tempos para colocar. Esc larga." : "Clique para pegar e colocar nos tempos, ou arraste"}
      onClick={() => onToggle?.()}
      onKeyDown={(event) => {
        // Enter pega/larga (clique-para-colocar); Espaço fica para arrastar por teclado.
        if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); onToggle?.(); }
        else listeners?.onKeyDown?.(event);
      }}
      data-discipline-card className={`w-full min-w-0 min-h-11 rounded-xl border border-l-4 px-3 py-2 select-none cursor-pointer hover:brightness-95 focus:ring-4 focus:ring-klasse-gold/20 ${aula.cor} ${isDragging ? "opacity-30" : ""} ${progress.complete && !selected && !isDragging ? "opacity-60" : ""} ${selected ? "ring-4 ring-klasse-gold/20" : ""}`}>
      <div className="flex min-w-0 items-start justify-between gap-2">
        <span lang="pt" className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] hyphens-auto text-sm font-semibold leading-snug text-foreground">{aula.disciplina}</span>
        <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </div>
      <p className="mt-0.5 text-sm tabular-nums text-muted-foreground">{progress.label}{selected ? " · na mão" : ""}</p>
    </div>
  );

});
DraggableSource.displayName = "DraggableSource";

const DraggableGridItem = ({ slotId, aula, children }: any) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `grid-${slotId}`,
    data: { baseId: aula.id, sourceSlot: slotId },
  });

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      className={"min-w-0 flex-1 w-full " + (isDragging ? "opacity-40" : "")}
    >
      {children}
    </div>
  );
};

function DayDrop({id,available,...props}:React.HTMLAttributes<HTMLDivElement>&{id:string;available:boolean}){
 const {setNodeRef}=useDroppable({id,disabled:!available});
 return <div {...props} ref={setNodeRef}/>;
}

export function TimetableBreakDragHandle({slotKey,disabled}:{slotKey:string;disabled:boolean}){
 const {setNodeRef,attributes,listeners,isDragging}=useDraggable({id:`break:${slotKey}`,data:{breakKey:slotKey},disabled});
 return <button type="button" ref={setNodeRef} {...attributes} {...listeners} disabled={disabled}
   aria-label="Arrastar intervalo" title="Arraste o intervalo depois de um tempo do mesmo dia"
   className={`min-h-11 min-w-11 touch-none rounded-md text-sm text-muted-foreground hover:bg-muted disabled:opacity-50 ${isDragging?"opacity-50":""}`}>⠿</button>;
}

const DroppableSlot = ({ id, children, dimmed, jointActive, hasConflict, isFilled, windowTarget, label, onClick, onKeyDown }: any) => {
  const { setNodeRef, isOver } = useDroppable({ id });

  return (
    <div
      ref={setNodeRef}
      data-timetable-slot={id}
      data-window-target={windowTarget||undefined}
      tabIndex={0}
      role="group"
      aria-label={label}
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={`
        group/slot p-2 border-r border-border transition-all h-full min-h-[72px] flex flex-col focus:ring-4 focus:ring-inset focus:ring-klasse-gold/20
        ${dimmed ? "bg-muted" : ""}
        ${isOver && !isFilled ? "bg-amber/5 ring-2 ring-inset ring-amber/30" : ""}
        ${jointActive ? "ring-2 ring-inset ring-klasse-green bg-klasse-green/5" : ""}
        ${hasConflict ? "bg-rose-50 ring-2 ring-inset ring-rose-200" : windowTarget ? "ring-2 ring-inset ring-klasse-green" : ""}
        ${!children && !isOver ? "hover:bg-muted" : ""}
      `}
    >
      {children || (
        <div className={`
            h-full w-full rounded-lg border-2 border-dashed flex items-center justify-center transition-all
            ${isOver ? "border-amber/40 bg-card" : "border-transparent opacity-0 hover:opacity-100 hover:border-border"}
        `}>
          {isOver && <span className="text-xs font-bold text-amber uppercase">Soltar</span>}
          {!isOver && <span className="text-xs font-bold text-muted-foreground uppercase">Vazio</span>}
        </div>
      )}
    </div>
  );
};

// Só existe enquanto se arrasta uma aula do quadro; ocupa a coluna sem empurrar nada.
const TrashDropzone = () => {
  const { setNodeRef, isOver } = useDroppable({ id: "trash" });
  return <div ref={setNodeRef} data-remove-zone className={`absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed px-3 text-center text-sm font-medium text-destructive ${isOver ? "border-destructive bg-rose-50" : "border-border bg-card"}`}>Largue aqui para retirar</div>;
};

type ResourceOption = {id:string;nome:string};
function ResourceAssignmentDialog({title,description,options,placeholder,onClose,onAssign}:{
  title:string;description:string;options:ResourceOption[];placeholder:string;
  onClose:()=>void;onAssign:(id:string)=>void|Promise<void>;
}){
  const [selected,setSelected]=useState("");
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const submit=async()=>{
    if(!selected||saving)return;
    setSaving(true);setError(null);
    try{await onAssign(selected);}
    catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar a atribuição.");}
    finally{setSaving(false);}
  };
  return <Dialog open onOpenChange={open=>{if(!open&&!saving)onClose()}}>
    <DialogContent closeButton={!saving} onInteractOutside={e=>e.preventDefault()} className="rounded-xl border-border bg-card">
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      <label className="text-sm font-medium">{placeholder}
        <select value={selected} disabled={saving} onChange={e=>setSelected(e.target.value)} className="mt-2 block min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm">
          <option value="">{placeholder}</option>
          {options.map(option=><option key={option.id} value={option.id}>{option.nome}</option>)}
        </select>
      </label>
      {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button variant="outline" disabled={saving} onClick={onClose}>Cancelar</Button><Button tone="gold" loading={saving} disabled={!selected} onClick={()=>void submit()}> {saving?"A guardar…":"Guardar"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

const AssignProfessorModal = ({aula,professores,onClose,onAssign}:{
  aula:SchedulerAula;professores:ResourceOption[];onClose:()=>void;onAssign:(id:string)=>void|Promise<void>;
}) => <ResourceAssignmentDialog title="Atribuir professor" description={aula.disciplina} options={professores} placeholder="Seleccione um professor" onClose={onClose} onAssign={onAssign}/>;

const AssignTurmaSalaModal = ({salas,onClose,onAssign}:{
  salas:ResourceOption[];onClose:()=>void;onAssign:(id:string)=>void|Promise<void>;
}) => <ResourceAssignmentDialog title="Definir sala da turma" description="Sala padrão do quadro de horários." options={salas} placeholder="Seleccione uma sala" onClose={onClose} onAssign={onAssign}/>;
