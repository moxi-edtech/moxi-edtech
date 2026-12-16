"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import {
  DndContext,
  DragOverlay,
  type DragEndEvent,
  type DragStartEvent,
  useDraggable,
  useDroppable,
} from "@dnd-kit/core";
import { AlertOctagon, Check, GripVertical, Save, Wand2, Trash2, Pencil, Plus } from "lucide-react"; // Adicionei Trash se precisar limpar

// --- TYPES ---
export type SchedulerSlot = {
  id: string;
  labelDefault: string;
  tipo: "aula" | "intervalo";
  horariosPorDia?: Record<string, string>;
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
};

type SchedulerBoardProps = {
  diasSemana?: string[];
  tempos?: SchedulerSlot[];
  aulas?: SchedulerAula[];
  grid?: Record<string, string | null>;
  onGridChange?: (grid: Record<string, string | null>) => void;
  onSalvar?: (grid: Record<string, string | null>) => void;
  onAutoCompletar?: () => void;
  autoCompleting?: boolean;
  slotLookup?: Record<string, string>;
  existingAssignments?: Array<{
    slot_id: string;
    professor_id: string | null;
    sala_id?: string | null;
  }>;
  conflictSlots?: Record<string, boolean>;
  conflictReasons?: Record<string, string[]>;
  salas?: Array<{ id: string; nome: string }>;
  professores?: Array<{ id: string; nome: string }>;
  onAssignProfessor?: (aula: SchedulerAula, professorUserId: string) => Promise<boolean | void> | boolean | void;
  onRequestProfessor?: (aula: SchedulerAula, slotKey: string) => void;
  teacherPicker?: {slotKey:string; content:React.ReactNode} | null;
  turmaSala?: string | null;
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

// --- COMPONENT ---
export function SchedulerBoard({
  diasSemana = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta"],
  tempos,
  aulas,
  grid: controlledGrid,
  onGridChange,
  onSalvar,
  onAutoCompletar,
  autoCompleting,
  slotLookup,
  existingAssignments = [],
  conflictSlots: externalConflictSlots,
  conflictReasons,
  salas,
  professores,
  onAssignProfessor,
  onRequestProfessor,
  teacherPicker,
  turmaSala,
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
}: SchedulerBoardProps) {
  const [grid, setGrid] = useState<Record<string, string | null>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editingSlot, setEditingSlot] = useState<string | null>(null);
  const [layout, setLayout] = useState<"auto"|"day"|"week">("auto");
  const [compact, setCompact] = useState(false);
  const [disciplineSearch, setDisciplineSearch] = useState("");
  const [selectedDay, setSelectedDay] = useState(diasSemana[0] ?? "Segunda");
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
  const assignmentOpen=Boolean(teacherPicker);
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
  const conflictSlots = externalConflictSlots ?? {};
  const conflictCount = Object.values(conflictSlots).filter(Boolean).length;

  // --- DND HANDLERS (Otimizados) ---
  const handleDragStart = useCallback((event: DragStartEvent) => {
    const baseId = event.active.data.current?.baseId as string | undefined;
    setActiveId(baseId ?? (event.active.id as string));
  }, []);

  const updateGrid = useCallback((nextGrid: Record<string, string | null>) => {
    setGrid(nextGrid);
    onGridChange?.(nextGrid);
  }, [onGridChange]);

  const handleSelectSlot = useCallback((slotKey: string, disciplinaId: string | null) => {
    if (busy || assignmentOpen || !slotLookup?.[slotKey] || (disciplinaId && !aulaById.has(disciplinaId))) return;
    updateGrid({ ...currentGrid, [slotKey]: disciplinaId });
  }, [aulaById, busy, assignmentOpen, currentGrid, slotLookup, updateGrid]);

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);

    const target = over?.id as string | undefined;
    const baseId = active.data.current?.baseId as string | undefined;
    const source = active.data.current?.sourceSlot as string | undefined;
    // A cancelled drop must never remove an existing lesson.
    if (busy || assignmentOpen || !target || !baseId || !aulaById.has(baseId) || source === target) return;
    if (target !== "trash" && !slotLookup?.[target]) return;
    if (source && !slotLookup?.[source]) return;
    const next = { ...currentGrid };
    if (target === "trash") {
      if (!source) return;
      next[source] = null;
    } else {
      if (source) next[source] = currentGrid[target] ?? null;
      next[target] = baseId;
    }
    updateGrid(next);
  }, [aulaById, busy, assignmentOpen, currentGrid, slotLookup, updateGrid]);

  const getAulaById = useCallback((id: string) => aulaById.get(id), [aulaById]);

  const effectiveTurmaSala = useMemo(() => {
    if (turmaSala) return turmaSala;
    const salaId = existingAssignments?.find((item) => item.sala_id)?.sala_id ?? null;
    if (!salaId) return null;
    const sala = (salas || []).find((item) => item.id === salaId);
    return sala?.nome ?? null;
  }, [turmaSala, existingAssignments, salas]);

  const shouldShowTurmaSalaWarning = useMemo(() => {
    if (effectiveTurmaSala || (!onAssignTurmaSala&&!onRequestTurmaSala)) return false;
    return Object.values(currentGrid).some((value) => Boolean(value));
  }, [effectiveTurmaSala, onAssignTurmaSala, onRequestTurmaSala, currentGrid]);

  // --- RENDERING ---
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
    <div ref={boardRef} className="min-w-0 w-full space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div role="group" aria-label="Visualização do horário" className="inline-flex gap-1 rounded-xl border border-border bg-muted/40 p-1">
        <Button type="button" variant={dayMode?"default":"outline"} aria-pressed={dayMode} disabled={assignmentOpen} onClick={()=>{setEditingSlot(null);setLayout("day");}} className="min-h-11">Por dia</Button>
        <Button type="button" variant={!dayMode?"default":"outline"} aria-pressed={!dayMode} disabled={assignmentOpen} onClick={()=>{setEditingSlot(null);setLayout("week");}} className="min-h-11">Semana</Button>
      </div>
      <p className="text-xs text-muted-foreground">{effectiveTurmaSala ? "Sala · " + effectiveTurmaSala : "Sala opcional"}</p>
    </div>
    <DndContext onDragStart={handleDragStart} onDragEnd={handleDragEnd} onDragCancel={() => setActiveId(null)}>
      <fieldset disabled={busy} aria-busy={busy} className="min-w-0 flex flex-col bg-card font-sora rounded-xl border border-border overflow-hidden">
        {dayMode ? <div className="min-w-0 space-y-3 p-2 sm:p-4">
          <StatusAlerts conflictCount={conflictCount} shouldShowTurmaSalaWarning={shouldShowTurmaSalaWarning && Boolean(onAssignTurmaSala||onRequestTurmaSala)} onSetAssigningTurmaSala={()=>{if(!busy){if(onRequestTurmaSala)onRequestTurmaSala();else setAssigningTurmaSala(true);}}}/>
          <div role="group" aria-label="Dia da semana" className="flex flex-wrap gap-1">
            {diasSemana.map(dia=><button key={dia} type="button" aria-pressed={activeDay===dia} aria-label={dia} disabled={assignmentOpen} onClick={()=>{setSelectedDay(dia);setEditingSlot(null);}} className={"min-h-11 min-w-0 flex-1 basis-10 rounded-xl border px-1 text-sm font-semibold "+(activeDay===dia?"border-primary bg-primary text-primary-foreground":"border-border bg-card text-foreground")}><span className="sm:hidden">{dia.slice(0,3)}</span><span className="hidden sm:inline">{dia}</span></button>)}
          </div>
          <h3 className="font-semibold text-foreground">{activeDay}</h3>
          {quadroUnavailable ? <p role="alert" className="text-sm text-destructive">Horário indisponível.</p> : (quadroLoading || disciplinasLoading) ? <div className="space-y-2" role="status"><p className="text-sm text-muted-foreground">A carregar horário…</p>{!disciplinasLoading && estoque.length>0 && <ul className="divide-y divide-border rounded-xl border border-border">{estoque.map(aula=><li key={aula.id} className="px-3 py-2 text-sm">{aula.disciplina}</li>)}</ul>}</div> : <div className="space-y-2">
            {tempos?.map(tempo=>{
              const key=activeDay+"-"+tempo.id;
              const aula=currentGrid[key]?getAulaById(currentGrid[key]!):undefined;
              const range=tempo.horariosPorDia?.[activeDay]||tempo.labelDefault;
              if(tempo.tipo==="intervalo")return <div key={tempo.id} className="rounded-xl border border-border bg-muted p-3 text-sm text-muted-foreground">{range} · Intervalo</div>;
              return <div key={tempo.id} className={"min-w-0 rounded-xl border p-3 "+(aula?aula.cor+" border-l-4":"bg-card border-border")+(conflictSlots[key]?" ring-2 ring-destructive border-destructive":"")}>
                <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-mono text-sm font-semibold">{range}</p>{conflictSlots[key]&&<span className="text-sm font-medium text-destructive">Conflito</span>}</div>
                {slotLookup?.[key]?<><label className="mt-2 block text-sm"><span className="sr-only">{activeDay}, {range}: disciplina</span><select disabled={assignmentOpen} value={currentGrid[key]??""} onChange={event=>handleSelectSlot(key,event.target.value||null)} className="block min-h-11 w-full min-w-0 rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground focus:ring-4 focus:ring-klasse-gold/20"><option value="">Tempo livre</option>{estoque.map(item=><option key={item.id} value={item.id}>{item.disciplina}</option>)}</select></label>
                {aula&&<div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span className="min-w-0 break-words">{aula.professorId?aula.professor:"Professor não indicado"}</span>{!aula.professorId&&(onRequestProfessor||onAssignProfessor)&&<Button type="button" variant="outline" disabled={assignmentOpen} onClick={()=>requestProfessor(aula,key)} className="min-h-11">Atribuir professor</Button>}</div>}</>:<p className="mt-2 text-sm text-muted-foreground">Sem tempo neste dia</p>}
                {teacherPicker?.slotKey===key&&teacherPicker.content}
                {conflictReasons?.[key]?.length?<p className="mt-2 text-sm text-destructive">{(conflictReasons[key] ?? []).join(" · ")}</p>:null}
              </div>;
            })}
          </div>}
          <details className="rounded-xl border border-border bg-card p-3"><summary className="cursor-pointer py-2 text-sm font-semibold">Disciplinas e tempos programados</summary>{disciplinasLoading ? <p role="status" className="text-sm text-muted-foreground">A carregar disciplinas…</p> : disciplinasError ? <p role="alert" className="text-sm text-destructive">Não foi possível carregar disciplinas.</p> : <ul className="mt-2 divide-y divide-border">{estoque.map(aula=><li key={aula.id} className="flex items-center justify-between gap-3 py-2 text-sm"><span className="flex min-w-0 items-center gap-2 break-words"><span aria-hidden="true" className={`size-3 shrink-0 rounded-full border-2 ${aula.cor}`}/>{aula.disciplina}</span><span className="shrink-0 font-mono">{aula.temposAlocados}</span></li>)}</ul>}</details>
        </div> : <div className="flex min-w-0 flex-col xl:flex-row">
        {/* SIDEBAR */}
        <div className="w-full xl:w-48 xl:shrink-0 bg-card border-b xl:border-b-0 xl:border-r border-border p-3 flex flex-col z-10">
          <div className="mb-3 space-y-2">
            <h2 className="text-sm font-semibold text-foreground">Disciplinas <span className="font-normal text-muted-foreground">({estoque.length})</span></h2>
            <input aria-label="Pesquisar disciplinas" placeholder="Pesquisar..." value={disciplineSearch} onChange={e=>setDisciplineSearch(e.target.value)} className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/>
            <p className="text-xs text-muted-foreground">Arraste para o quadro.</p>
          </div>

          <StatusAlerts
            conflictCount={conflictCount}
            shouldShowTurmaSalaWarning={shouldShowTurmaSalaWarning && Boolean(onAssignTurmaSala||onRequestTurmaSala)}
            onSetAssigningTurmaSala={() => { if (!busy){if(onRequestTurmaSala)onRequestTurmaSala();else setAssigningTurmaSala(true);} }}
          />

          <div className="grid grid-cols-2 lg:grid-cols-1 gap-2 max-h-64 lg:max-h-[560px] overflow-y-auto pr-1 custom-scrollbar">
            {visibleDisciplines.map((aula) => (
              <DraggableSource key={aula.id} aula={aula} />
            ))}
            {disciplinasLoading ? <p role="status" className="col-span-full py-3 text-sm text-muted-foreground">A carregar disciplinas…</p> : disciplinasError ? <p role="alert" className="col-span-full py-3 text-sm text-destructive">Não foi possível carregar disciplinas.</p> : !visibleDisciplines.length && <p className="col-span-full py-3 text-xs text-muted-foreground">Nenhuma disciplina encontrada.</p>}
          </div>

          <TrashDropzone active={Boolean(activeId)} />

        </div>

        {/* GRID */}
        <div className="min-w-0 flex-1 overflow-x-auto bg-card">
          {quadroUnavailable ? <p role="alert" className="p-4 text-sm text-destructive">Horário indisponível.</p> : (quadroLoading || disciplinasLoading) ? <p role="status" className="p-4 text-sm text-muted-foreground">A carregar horário…</p> : <div className="bg-card overflow-hidden min-w-[700px]">
            <GridHeader diasSemana={diasSemana} />
            {tempos?.map((tempo) => (
              <GridRow
                key={tempo.id}
                tempo={tempo}
                diasSemana={diasSemana}
                grid={currentGrid}
                conflictSlots={conflictSlots}
                conflictReasons={conflictReasons}
                getAulaById={getAulaById}
                aulas={estoque}
                slotLookup={slotLookup}
                onSelectSlot={handleSelectSlot}
                editingSlot={editingSlot}
                setEditingSlot={setEditingSlot}
                onAssignProfessor={busy||assignmentOpen ? undefined : (onRequestProfessor??onAssignProfessor)}
                teacherPicker={teacherPicker} assignmentOpen={assignmentOpen}
                setAssigningProfessor={requestProfessor}
                effectiveTurmaSala={effectiveTurmaSala}
                salas={salas}
              />
            ))}
          </div>}
        </div>

        </div>}
        {!externalActions&&<TimetableEditorActions onGenerate={onAutoCompletar} generating={autoCompleting} onSave={onSalvar?()=>onSalvar(currentGrid):undefined} onPublish={onPublicar?()=>onPublicar(currentGrid):undefined} canPublish={canPublicar} publishDisabledReason={publishDisabledReason} publishing={publishing} busy={busy}/>}
        <DragOverlay>{overlayItem}</DragOverlay>
      </fieldset>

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
    </div>
  );
}

// --- OPTIMIZED SUB-COMPONENTS ---

const StatusAlerts = React.memo(({
  conflictCount,
  shouldShowTurmaSalaWarning,
  onSetAssigningTurmaSala
}: any) => (
  <>
    {conflictCount > 0 && (
      <div className="mb-3 rounded-xl border border-destructive/30 bg-card p-2 text-xs text-destructive">
        <div className="font-semibold">{conflictCount} conflito(s) no quadro.</div>
        <div className="mt-1">Revise os slots destacados antes de publicar.</div>
      </div>
    )}
    {shouldShowTurmaSalaWarning && (
      <div className="mb-3 rounded-xl border border-border bg-card p-2 text-xs text-foreground">
        <div className="font-medium">Sala opcional por definir</div>
        <button
          type="button"
          onClick={onSetAssigningTurmaSala}
          className="mt-2 w-full rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground"
        >
          Definir sala
        </button>
      </div>
    )}
  </>
));
StatusAlerts.displayName = "StatusAlerts";

export function TimetableEditorActions({onGenerate,onSave,onPublish,busy=false,generating=false,publishing=false,canSave=true,canPublish=false,publishLabel="Publicar horário",publishDisabledReason}:{onGenerate?:()=>void;onSave?:()=>void;onPublish?:()=>void;busy?:boolean;generating?:boolean;publishing?:boolean;canSave?:boolean;canPublish?:boolean;publishLabel?:string;publishDisabledReason?:string}) {
  return <div className="grid w-full grid-cols-2 items-center gap-2 sm:flex sm:w-auto sm:flex-wrap">
    {onGenerate&&<Button type="button" variant="outline" className="min-h-11 whitespace-normal" disabled={busy||generating||publishing} onClick={onGenerate}><Wand2 size={16}/>{generating?"A gerar…":"Gerar horário"}</Button>}
    {onPublish&&<Button type="button" tone="gold" className="min-h-11 whitespace-normal" disabled={busy||generating||publishing||!canPublish} title={!canPublish?publishDisabledReason:undefined} onClick={onPublish}><Check size={16}/>{publishing?"A publicar…":publishLabel}</Button>}
    {onSave&&<Button type="button" variant="ghost" className="col-span-2 min-h-10 whitespace-normal text-muted-foreground sm:order-first" disabled={busy||generating||publishing||!canSave} onClick={onSave}><Save size={16}/>Guardar rascunho</Button>}
  </div>;
}

const GridHeader = React.memo(({ diasSemana }: { diasSemana: string[] }) => (
  <div className="grid border-b border-border bg-muted/40" style={{gridTemplateColumns:`5rem repeat(${diasSemana.length},minmax(0,1fr))`}}>
    <div className="p-3 border-r border-border text-[10px] font-bold text-muted-foreground uppercase tracking-widest text-center flex items-center justify-center">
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
  conflictReasons,
  getAulaById,
  aulas,
  slotLookup,
  onSelectSlot,
  editingSlot,
  setEditingSlot,
  onAssignProfessor,
  setAssigningProfessor,
  teacherPicker, assignmentOpen,
  effectiveTurmaSala,
  salas,
}: any) => {
  const defaultRange = tempo.labelDefault.split(" - ");
  const horarios = tempo.horariosPorDia || {};
  const uniqueRanges = Array.from(new Set(Object.values(horarios)));
  const hasDifferentTimes = uniqueRanges.length > 1;

  return (
    <div className={"grid border-b border-border last:border-b-0 "+(tempo.tipo === "intervalo" ? "min-h-10" : "min-h-[72px]")} style={{gridTemplateColumns:`5rem repeat(${diasSemana.length},minmax(0,1fr))`}}>
      <div className="p-2 border-r border-border bg-muted/30 flex flex-col justify-center items-center text-xs">
        <span className="font-bold text-foreground mb-1">{defaultRange[0] || "—"}</span>
        <span className="text-muted-foreground text-[10px]">{defaultRange[1] || ""}</span>
        {hasDifferentTimes && (
          <span className="mt-1 text-[9px] font-semibold text-amber-600">Horário varia</span>
        )}
        {tempo.tipo === "intervalo" && (
          <span className="mt-2 px-2 py-0.5 bg-amber-100 text-amber-700 rounded-full font-bold text-[9px] uppercase tracking-wide">
            Intervalo
          </span>
        )}
      </div>

      {tempo.tipo === "intervalo" ? (
        <div className="bg-muted/40 flex items-center justify-center" style={{gridColumn:`span ${diasSemana.length}`}}>
          <span className="text-xs font-medium text-muted-foreground">
            Recreio
          </span>
        </div>
      ) : (
        diasSemana.map((dia: string) => (
          <GridCell
            key={`${dia}-${tempo.id}`}
            dia={dia}
            tempoId={tempo.id}
            horarioDia={horarios[dia] || tempo.labelDefault}
            showTime={hasDifferentTimes || (horarios[dia] && horarios[dia] !== tempo.labelDefault)}
            aulaId={grid[`${dia}-${tempo.id}`]}
            hasConflict={Boolean(conflictSlots?.[`${dia}-${tempo.id}`])}
            conflictReason={conflictReasons?.[`${dia}-${tempo.id}`]}
            getAulaById={getAulaById}
            aulas={aulas}
            slotAvailable={Boolean(slotLookup?.[`${dia}-${tempo.id}`])}
            onSelectSlot={onSelectSlot}
            editingSlot={editingSlot}
            setEditingSlot={setEditingSlot}
            onAssignProfessor={onAssignProfessor}
            setAssigningProfessor={setAssigningProfessor}
            teacherPicker={teacherPicker} assignmentOpen={assignmentOpen}
            effectiveTurmaSala={effectiveTurmaSala}
            salas={salas}
          />
        ))
      )}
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
  conflictReason,
  getAulaById,
  aulas,
  slotAvailable,
  onSelectSlot,
  editingSlot,
  setEditingSlot,
  onAssignProfessor,
  setAssigningProfessor,
  teacherPicker, assignmentOpen,
  effectiveTurmaSala,
  salas
}: any) => {
  const slotId = `${dia}-${tempoId}`;
  const aula = aulaId ? getAulaById(aulaId) : null;
  if (!slotAvailable) return <div className="border-r border-border bg-muted/40 p-2 text-xs text-muted-foreground">Sem tempo</div>;

  return (
    <DroppableSlot id={slotId} hasConflict={hasConflict} isFilled={!!aula}>
      {!aula && showTime && <p className="px-1 text-xs text-muted-foreground">{horarioDia}</p>}
      {aula ? (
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
      ) : null}
      {hasConflict && conflictReason?.length ? <p className="px-1 text-xs text-destructive break-words">{conflictReason.join(" · ")}</p> : null}
      {teacherPicker?.slotKey===slotId&&teacherPicker.content}
      {editingSlot === slotId && !assignmentOpen ? <select
        autoFocus
        onBlur={() => setEditingSlot(null)}
        onKeyDown={(event) => { if (event.key === "Escape") setEditingSlot(null); }}
        aria-label={`${dia}, ${horarioDia}: disciplina`}
        value={aulaId ?? ""}
        onChange={(event) => { onSelectSlot(slotId, event.target.value || null); setEditingSlot(null); }}
        className="mt-1 w-full min-w-0 rounded-xl border border-border bg-card p-1.5 text-xs text-foreground focus:ring-4 focus:ring-klasse-gold/20"
      >
        <option value="">Tempo livre</option>
        {(aulas as SchedulerAula[]).map((item) => <option key={item.id} value={item.id}>{item.disciplina}</option>)}
      </select> : <button type="button" disabled={assignmentOpen} onClick={()=>setEditingSlot(slotId)} aria-label={`${aula ? "Editar" : "Adicionar"} disciplina: ${dia}, ${horarioDia}`} className={aula ? "mt-0.5 inline-flex items-center justify-end gap-1 self-end rounded-xl px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" : "flex min-h-12 w-full flex-1 items-center justify-center gap-1 rounded-xl border border-dashed border-border px-2 py-2 text-xs text-muted-foreground hover:border-klasse-gold hover:text-foreground"}>{aula?<Pencil size={14}/>:<Plus size={14}/>} {aula?"Editar":"Adicionar"}</button>}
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
      group h-full w-full rounded-xl px-2.5 py-2 border border-l-4 text-foreground
      flex flex-col justify-between cursor-grab active:cursor-grabbing hover:brightness-95 transition-all
      ${aula.cor}
    `} title={conflictReason?.length ? conflictReason.join(" · ") : undefined}>
      <div className="flex justify-between items-start">
        <span className="font-semibold text-sm leading-tight break-words">{aula.disciplina}</span>
        {(hasConflict || aula.conflito) && (
          <AlertOctagon className="h-4 w-4 shrink-0 text-destructive" aria-label="Conflito" />
        )}
      </div>
      <div className="space-y-1">
        {horarioDia && <div className="text-xs text-muted-foreground">{horarioDia}</div>}
        {aula.professorId ? (
          <div className="text-xs font-medium opacity-80 truncate leading-tight" title={aula.professor}>
            {aula.professor}
          </div>
        ) : (
          <div className="text-xs font-medium opacity-70 leading-tight">
            Professor não indicado
          </div>
        )}
        {!aula.professorId && onAssignProfessor ? (
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              setAssigningProfessor(aula);
            }}
            className="text-xs font-semibold underline text-foreground"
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

const DraggableSource = React.memo(({ aula }: { aula: SchedulerAula }) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `source-${aula.id}`,
    data: { baseId: aula.id },
  });

  return (
    <div ref={setNodeRef} {...listeners} {...attributes}
      className={`rounded-xl border border-l-4 px-3 py-2 select-none cursor-grab active:cursor-grabbing hover:brightness-95 ${aula.cor} ${isDragging ? "opacity-30" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-foreground">{aula.disciplina}</span>
        <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground" />
      </div>
      <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">{aula.temposAlocados} tempos</p>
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

const DroppableSlot = ({ id, children, hasConflict, isFilled }: any) => {
  const { setNodeRef, isOver } = useDroppable({ id });

  return (
    <div
      ref={setNodeRef}
      className={`
        p-1 border-r border-border transition-all h-full min-h-[72px] flex flex-col
        ${isOver && !isFilled ? "bg-amber/5 ring-2 ring-inset ring-amber/30" : ""}
        ${hasConflict ? "bg-rose-50 ring-2 ring-inset ring-rose-200" : ""}
        ${!children && !isOver ? "hover:bg-muted" : ""}
      `}
    >
      {children || (
        <div className={`
            h-full w-full rounded-lg border-2 border-dashed flex items-center justify-center transition-all
            ${isOver ? "border-amber/40 bg-card" : "border-transparent opacity-0 hover:opacity-100 hover:border-border"}
        `}>
          {isOver && <span className="text-[10px] font-bold text-amber uppercase">Soltar</span>}
          {!isOver && <span className="text-[10px] font-bold text-muted-foreground uppercase">Vazio</span>}
        </div>
      )}
    </div>
  );
};

const TrashDropzone = ({ active }: { active: boolean }) => {
  const { setNodeRef, isOver } = useDroppable({ id: "trash" });
  const highlight = isOver || active;

  return (
    <div
      ref={setNodeRef}
      className={`mt-4 rounded-xl border px-3 py-2 text-xs font-bold uppercase tracking-wide text-center transition-all ${
        highlight
          ? "border-rose-400 bg-rose-50 text-rose-700"
          : "border-border bg-card text-muted-foreground"
      }`}
    >
      Arraste aqui para remover
    </div>
  );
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
        <select value={selected} disabled={saving} onChange={e=>setSelected(e.target.value)} className="mt-2 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm">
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
