"use client";

import { useMemo, useState } from "react";
import { moveTimetableBreak } from "@/lib/horarios/move-break";
import {
  Clock, Plus, Trash2, Coffee, Sun, Moon, Sunset, GripVertical,
  Save, Wand2
} from "lucide-react";
import { buildTurnoTemplate } from "@/lib/horarios/turno-template";
import { cascadeSlots, type CascadeResult, type CascadeScope, type CascadeSlot } from "@/lib/horarios/slot-cascade";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { Button } from "@/components/ui/Button";

// --- TYPES (Mantidos) ---
export type HorarioSlot = {
  id: string;
  turno_id: string;
  dia_semana: number; // 1 = Segunda
  ordem: number;
  inicio: string;
  fim: string;
  is_intervalo?: boolean | null;
  nome?: string;
};

// --- CONSTANTS ---
const TURNOS = [
    { id: "matinal", label: "Manhã", icon: Sun, color: "text-klasse-gold-900 dark:text-klasse-gold-300-500 bg-amber-50" },
    { id: "tarde", label: "Tarde", icon: Sunset, color: "text-orange-500 bg-orange-50" },
    { id: "noite", label: "Noite", icon: Moon, color: "text-indigo-500 bg-indigo-50" },
];

const DIAS = [
  { id: 1, label: "Segunda", short: "Seg" },
  { id: 2, label: "Terça", short: "Ter" },
  { id: 3, label: "Quarta", short: "Qua" },
  { id: 4, label: "Quinta", short: "Qui" },
  { id: 5, label: "Sexta", short: "Sex" },
  { id: 6, label: "Sábado", short: "Sáb" },
];

// --- COMPONENT ---
type SlotsConfigProps = {
  turnos?: Array<{ id: string; nome?: string; label?: string }>;
  value: HorarioSlot[];
  onChange: (slots: HorarioSlot[]) => void;
  onSave: () => void | Promise<void>;
  initialTurno?: string;
  initialDay?: number;
  initialSlotId?: string;
  persistedIds?: ReadonlySet<string>;
};

export function SlotsConfig({ value, onChange, onSave, initialTurno = "matinal", initialDay = 1, initialSlotId, persistedIds }: SlotsConfigProps) {
  const { success, warning } = useToast();
  const [activeTurno, setActiveTurno] = useState(initialTurno);
  const [activeDia, setActiveDia] = useState(DIAS.some(d=>d.id===initialDay)?initialDay:1);
  const [movingBreak,setMovingBreak]=useState<string|null>(null);
  const [draggedBreak,setDraggedBreak]=useState<string|null>(null);
  const [dropTarget,setDropTarget]=useState<string|null>(null);
  const [breakNotice,setBreakNotice]=useState("");
  const [showGenerator, setShowGenerator] = useState(false); // Esconde o gerador por padrão
  const [editingId, setEditingId] = useState<string | null>(initialSlotId??null);
  const [cascade, setCascade] = useState<{ slotId: string; change: { inicio?: string; fim?: string }; scope: CascadeScope; result: CascadeResult; previewOpen: boolean } | null>(null);
  const [undoSnapshot, setUndoSnapshot] = useState<HorarioSlot[] | null>(null);

  const timeToMinutes = (time: string) => {
    const [hour, minute] = time.split(":").map(Number);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return Number.NaN;
    return hour * 60 + minute;
  };

  // Filtra slots do dia/turno atual
  const currentSlots = useMemo(() => {
    return value
      .filter((s: HorarioSlot) => s.turno_id === activeTurno && s.dia_semana === activeDia)
      .sort((a: any, b: any) => a.ordem - b.ordem);
  }, [value, activeTurno, activeDia]);

  const slotIssues = useMemo(() => {
    const invalid = new Set<string>();
    const overlap = new Set<string>();
    const normalSlots = currentSlots.filter((slot) => !slot.is_intervalo);

    for (const slot of currentSlots) {
      const start = timeToMinutes(slot.inicio);
      const end = timeToMinutes(slot.fim);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
        invalid.add(slot.id);
      }
    }

    for (let i = 0; i < normalSlots.length; i += 1) {
      const a = normalSlots[i];
      const aStart = timeToMinutes(a.inicio);
      const aEnd = timeToMinutes(a.fim);
      if (!Number.isFinite(aStart) || !Number.isFinite(aEnd)) continue;
      for (let j = i + 1; j < normalSlots.length; j += 1) {
        const b = normalSlots[j];
        const bStart = timeToMinutes(b.inicio);
        const bEnd = timeToMinutes(b.fim);
        if (!Number.isFinite(bStart) || !Number.isFinite(bEnd)) continue;
        if (aStart < bEnd && bStart < aEnd) {
          overlap.add(a.id);
          overlap.add(b.id);
        }
      }
    }

    return { invalid, overlap };
  }, [currentSlots]);

  // Actions
  const handleRemove = (id: string) => {
    if (persistedIds?.has(id)) return;
    if (editingId === id) setEditingId(null);
    onChange(value.filter((s: HorarioSlot) => s.id !== id));
    success("Novo tempo retirado da edição.");
  };

  const updateSlot = (id: string, changes: Partial<HorarioSlot>) => {
    onChange(value.map((slot: HorarioSlot) => slot.id === id ? { ...slot, ...changes } : slot));
  };

  // Mudar início/fim propõe recálculo em cascata com preview; nada muda
  // até aplicar, e aplicar continua por guardar (confirmação ao guardar).
  const proposeCascade = (id: string, change: { inicio?: string; fim?: string }) => {
    if (!change.inicio && !change.fim) { setCascade(null); return; }
    const scope = cascade?.slotId === id ? cascade.scope : "dia";
    setCascade({
      slotId: id,
      change,
      scope,
      result: cascadeSlots(value, id, change, scope),
      previewOpen: cascade?.slotId === id && cascade.previewOpen,
    });
  };
  const changeCascadeScope = (scope: CascadeScope) => {
    if (!cascade) return;
    setCascade({ ...cascade, scope, result: cascadeSlots(value, cascade.slotId, cascade.change, scope) });
  };
  const applyCascade = () => {
    if (!cascade || cascade.result.error || !cascade.result.changes.length) return;
    setUndoSnapshot(value);
    const byId = new Map<string, CascadeSlot>(cascade.result.slots.map((s) => [s.id, s]));
    onChange(value.map((slot) => { const next = byId.get(slot.id); return next ? { ...slot, inicio: next.inicio, fim: next.fim } : slot; }));
    setCascade(null);
    success("Tempos recalculados. Guarde para aplicar.");
  };
  const applySingle = () => {
    if (!cascade) return;
    setUndoSnapshot(value);
    updateSlot(cascade.slotId, cascade.change);
    setCascade(null);
  };

  const moveBreak = (breakId:string,afterId:string|null) => {
    const next=moveTimetableBreak(value,breakId,afterId);
    setDraggedBreak(null);setDropTarget(null);
    if(!next){setBreakNotice("Reveja as horas deste dia antes de mover o intervalo.");return;}
    setMovingBreak(null);
    if(next.every((slot,i)=>slot===value[i]))return;
    setUndoSnapshot(value);setBreakNotice("Intervalo movido. Guarde para aplicar.");onChange(next);
  };
  const handleApplyGenerator = (newSlots: HorarioSlot[]) => {
      // A generator must never replace an existing day or append duplicate positions.
      const occupied = new Set(value.map(s => s.turno_id + ":" + s.dia_semana));
      const accepted = newSlots.filter(s => !occupied.has(s.turno_id + ":" + s.dia_semana));
      if (!accepted.length) { warning("Não há dias vazios na selecção."); return; }
      onChange([...value, ...accepted]);
      setShowGenerator(false);
      success("Tempos preparados apenas nos dias vazios. Guarde para aplicar.");
  };

  const handleAddSlot = () => {
    const ordered = [...currentSlots].sort((a, b) => a.ordem - b.ordem);
    const previous = ordered[ordered.length - 1];
    const defaultStart = activeTurno === "tarde" ? "13:30" : activeTurno === "noite" ? "18:30" : "07:30";
    const start = previous?.fim?.slice(0, 5) || defaultStart;
    const [hours, minutes] = start.split(":").map(Number);
    const endTotal = (hours * 60) + minutes + 45;
    const end = `${String(Math.floor(endTotal / 60) % 24).padStart(2, "0")}:${String(endTotal % 60).padStart(2, "0")}`;
    const nextSlot: HorarioSlot = {
      id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `slot-${Date.now()}`,
      turno_id: activeTurno,
      dia_semana: activeDia,
      ordem: (previous?.ordem ?? 0) + 1,
      inicio: start,
      fim: end,
      is_intervalo: false,
      nome: `${ordered.length + 1}º Aula`,
    };
    onChange([...value, nextSlot]);
    setEditingId(nextSlot.id);
    success("Tempo adicionado. Ajuste o horário e salve a estrutura.");
  };

  // Acrescenta o mesmo tempo novo de segunda a sexta, saltando dias onde
  // sobreporia um tempo existente. Fica em edição até guardar (confirmação
  // de impacto e verificação pós-gravação vivem em quem guarda).
  const handleAddWeekdays = () => {
    const ordered = [...currentSlots].sort((a, b) => a.ordem - b.ordem);
    const previous = ordered[ordered.length - 1];
    const defaultStart = activeTurno === "tarde" ? "13:30" : activeTurno === "noite" ? "18:30" : "07:30";
    const start = previous?.fim?.slice(0, 5) || defaultStart;
    const [hours, minutes] = start.split(":").map(Number);
    const endTotal = (hours * 60) + minutes + 45;
    const end = `${String(Math.floor(endTotal / 60) % 24).padStart(2, "0")}:${String(endTotal % 60).padStart(2, "0")}`;
    const created: HorarioSlot[] = [];
    let skipped = 0;
    for (const dia of [1, 2, 3, 4, 5]) {
      const daySlots = value.filter((slot) => slot.turno_id === activeTurno && slot.dia_semana === dia);
      const overlaps = daySlots.some((slot) => timeToMinutes(start) < timeToMinutes(slot.fim) && timeToMinutes(slot.inicio) < timeToMinutes(end));
      if (overlaps) { skipped += 1; continue; }
      created.push({
        id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `slot-${Date.now()}-${dia}`,
        turno_id: activeTurno,
        dia_semana: dia,
        ordem: Math.max(0, ...daySlots.map((slot) => slot.ordem)) + 1,
        inicio: start,
        fim: end,
        is_intervalo: false,
        nome: `${daySlots.length + 1}º Aula`,
      });
    }
    if (!created.length) { warning("Não foi possível adicionar: o novo tempo sobrepõe tempos existentes em todos os dias úteis."); return; }
    onChange([...value, ...created]);
    setEditingId((created.find((slot) => slot.dia_semana === activeDia) ?? created[0]).id);
    success(`${created.length} tempo(s) preparado(s) de segunda a sexta${skipped ? `; ${skipped} dia(s) ignorado(s) por sobreposição` : ""}. Ajuste e guarde para aplicar.`);
  };

  const currentTurnoData = TURNOS.find(t => t.id === activeTurno);
  const TurnoIcon = currentTurnoData?.icon || Sun;

  return (
    <div className="max-w-5xl mx-auto space-y-4 font-sora text-foreground">

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-28 flex-col gap-1 text-xs font-medium text-muted-foreground">Turno
          <select value={activeTurno} onChange={e=>{setActiveTurno(e.target.value);setEditingId(null);setCascade(null);setMovingBreak(null);setShowGenerator(false);setBreakNotice("");}}
            className="min-h-11 rounded-lg border border-border bg-card px-2 text-sm text-foreground">
            {TURNOS.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
        <label className="flex min-w-28 flex-col gap-1 text-xs font-medium text-muted-foreground">Dia
          <select value={activeDia} onChange={e=>{setActiveDia(Number(e.target.value));setEditingId(null);setCascade(null);setMovingBreak(null);setShowGenerator(false);setBreakNotice("");}}
            className="min-h-11 rounded-lg border border-border bg-card px-2 text-sm text-foreground">
            {DIAS.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </label>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" onClick={()=>setShowGenerator(!showGenerator)} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm hover:bg-muted">
            <Wand2 className="h-4 w-4"/>{showGenerator?"Fechar gerador":"Gerar dias vazios"}
          </button>
          {undoSnapshot && !cascade && <button type="button" onClick={() => { onChange(undoSnapshot); setUndoSnapshot(null); }} className="min-h-11 rounded-lg px-2 text-sm hover:bg-muted">Desfazer</button>}
          <button type="button" onClick={onSave} disabled={!!cascade} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-klasse-gold px-3 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">
            <Save className="h-4 w-4"/>Guardar
          </button>
        </div>
      </div>

      <div>
         {/* MAIN: TIMELINE */}
         <div>
            {showGenerator ? (
               <GeradorPanel
                  turno={activeTurno}
                  dia={activeDia}
                  onGenerate={handleApplyGenerator}
                  onCancel={() => setShowGenerator(false)}
               />
            ) : (
               <div className="bg-card rounded-xl border border-border flex flex-col">
                  {/* Header da Timeline */}
                  <div className="p-3 border-b border-border flex flex-wrap gap-2 justify-between items-center bg-muted/40 rounded-t-xl">
                     <div className="flex items-center gap-3">
                        <div className={`p-2 rounded-xl ${currentTurnoData?.color}`}>
                           <TurnoIcon className="w-5 h-5" />
                        </div>
                        <div>
                           <h2 className="text-lg font-bold text-foreground">
                              {currentTurnoData?.label} • {DIAS.find(d => d.id === activeDia)?.label}
                           </h2>
                           <p className="text-xs text-muted-foreground">
                              {currentSlots.filter(s=>!s.is_intervalo).length} aulas · {currentSlots.filter(s=>s.is_intervalo).length} intervalos
                           </p>
                        </div>
                     </div>
                     <div className="flex flex-wrap items-center gap-2">
                       <button type="button" onClick={handleAddSlot} className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-klasse-gold-900 dark:text-klasse-gold-300 hover:underline">
                          <Plus className="w-4 h-4" /> Adicionar tempo
                       </button>
                       <details className="relative"><summary className="inline-flex min-h-11 cursor-pointer items-center rounded-lg px-2 text-sm hover:bg-muted">Mais</summary>
                         <button type="button" onClick={handleAddWeekdays} className="min-h-11 px-2 text-sm text-klasse-green">Adicionar tempo de segunda a sexta</button>
                       </details>
                     </div>
                  </div>

                  {/* Lista de Slots */}
                  <div className="flex-1 p-3 space-y-0 relative">
                     {currentSlots.length === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center text-muted-foreground py-20 opacity-50">
                           <Clock className="w-16 h-16 mb-4 text-muted-foreground/40" />
                           <p>Nenhum horário definido para este dia.</p>
                           <button onClick={() => setShowGenerator(true)} className="mt-4 inline-flex min-h-11 items-center text-klasse-gold-900 dark:text-klasse-gold-300 font-bold text-sm underline">
                              Usar Gerador Automático
                           </button>
                        </div>
                     ) : (
                        <div className="divide-y divide-border">
                           {breakNotice&&<p role="status" className="py-2 text-sm text-muted-foreground">{breakNotice}</p>}
                           {draggedBreak&&<div data-drop-start className={`rounded-md py-2 text-center text-xs ${dropTarget==="start"?"bg-muted font-semibold":"text-muted-foreground"}`}
                             onDragOver={e=>{e.preventDefault();setDropTarget("start");}}
                             onDrop={e=>{e.preventDefault();moveBreak(draggedBreak,null);}}>Mover para antes da primeira aula</div>}
                           {currentSlots.map((slot,index) => {
                             const number=currentSlots.slice(0,index+1).filter(s=>!s.is_intervalo).length;
                             const title=slot.is_intervalo?"Intervalo":`${number}.ª aula`;
                             const invalid=slotIssues.invalid.has(slot.id)||slotIssues.overlap.has(slot.id);
                             return <div key={slot.id} data-slot-id={slot.id} className={`py-1 ${dropTarget===slot.id?"bg-muted":""}`}
                               onDragOver={e=>{if(draggedBreak&&!slot.is_intervalo){e.preventDefault();setDropTarget(slot.id);}}}
                               onDrop={e=>{if(draggedBreak&&!slot.is_intervalo){e.preventDefault();moveBreak(draggedBreak,slot.id);}}}>
                               <div className="flex min-h-11 flex-wrap items-center gap-x-3 px-2">
                                 {slot.is_intervalo&&<button type="button" className="inline-flex min-h-11 min-w-11 cursor-grab items-center justify-center rounded-lg hover:bg-muted"
                                   aria-label="Mover intervalo" aria-expanded={movingBreak===slot.id}
                                   draggable={!cascade} onDragStart={e=>{e.dataTransfer.setData("text/plain",slot.id);e.dataTransfer.effectAllowed="move";setDraggedBreak(slot.id);}}
                                   onDragEnd={()=>{setDraggedBreak(null);setDropTarget(null);}}
                                   onClick={()=>{setCascade(null);setEditingId(null);setMovingBreak(movingBreak===slot.id?null:slot.id);}}><GripVertical className="h-4 w-4"/></button>}
                                 <span className="flex flex-1 items-center gap-2 text-sm font-medium">{slot.is_intervalo&&<Coffee className="h-4 w-4"/>}{title}</span>
                                 {invalid&&<span className="text-xs text-destructive">{slotIssues.invalid.has(slot.id)?"Horário inválido":"Sobreposição"}</span>}
                                 <button type="button" className="min-h-11 rounded-lg px-2 text-sm tabular-nums hover:bg-muted"
                                   aria-label={`Editar horas: ${title}`} aria-expanded={editingId===slot.id}
                                   onClick={()=>{setMovingBreak(null);setCascade(null);setEditingId(editingId===slot.id?null:slot.id);}}>{slot.inicio.slice(0,5)}–{slot.fim.slice(0,5)}</button>
                               </div>
                               {movingBreak===slot.id&&<label className="flex flex-wrap items-center gap-2 px-2 pb-2 text-sm">Mover para
                                 <select className="min-h-11 rounded-lg border border-border bg-card px-2" value=""
                                   onChange={e=>{if(e.target.value)moveBreak(slot.id,e.target.value==="start"?null:e.target.value);}}>
                                   <option value="">Escolher posição</option><option value="start">Antes da primeira aula</option>
                                   {currentSlots.filter(s=>!s.is_intervalo).map((s,i)=><option key={s.id} value={s.id}>Depois da {i+1}.ª aula</option>)}
                                 </select></label>}
                               {editingId===slot.id&&<div className="flex flex-wrap items-end gap-3 px-2 pb-2 text-sm">
                                 <label>Início<input type="time" value={(cascade?.slotId===slot.id&&cascade.change.inicio)||slot.inicio.slice(0,5)}
                                   onChange={e=>proposeCascade(slot.id,{...((cascade?.slotId===slot.id)?cascade.change:{}),inicio:e.target.value})}
                                   className="block min-h-11 rounded-lg border border-border px-2"/></label>
                                 <label>Fim<input type="time" value={(cascade?.slotId===slot.id&&cascade.change.fim)||slot.fim.slice(0,5)}
                                   onChange={e=>proposeCascade(slot.id,{...((cascade?.slotId===slot.id)?cascade.change:{}),fim:e.target.value})}
                                   className="block min-h-11 rounded-lg border border-border px-2"/></label>
                                 <label>Tipo<select value={slot.is_intervalo?"intervalo":"aula"} onChange={e=>updateSlot(slot.id,{is_intervalo:e.target.value==="intervalo"})}
                                   className="block min-h-11 rounded-lg border border-border bg-card px-2"><option value="aula">Aula</option><option value="intervalo">Intervalo</option></select></label>
                                 {!persistedIds?.has(slot.id)&&<button type="button" onClick={()=>handleRemove(slot.id)} className="inline-flex min-h-11 items-center gap-1 text-destructive"><Trash2 className="h-4 w-4"/>Remover</button>}
                               </div>}
                               {cascade?.slotId === slot.id && <div className="space-y-2 px-2 pb-3" role="group" aria-label={`Ajuste de horas: ${title}`}>
                                 <div className="flex flex-wrap items-center gap-2">
                                   <button type="button" onClick={applySingle} className="min-h-11 rounded-lg border border-border px-3 text-sm font-semibold">Só este tempo</button>
                                   <button type="button" aria-expanded={cascade.previewOpen} onClick={() => setCascade({ ...cascade, previewOpen: !cascade.previewOpen })} className="min-h-11 rounded-lg px-3 text-sm hover:bg-muted">Ajustar os seguintes</button>
                                   <button type="button" onClick={() => setCascade(null)} className="min-h-11 rounded-lg px-3 text-sm text-muted-foreground">Cancelar</button>
                                 </div>
                                 {cascade.previewOpen && <div className="space-y-2 rounded-lg border border-border p-3" role="region" aria-label="Recálculo dos tempos">
                                   <div className="flex flex-wrap items-center gap-2">
                                     <span className="text-sm font-semibold">Âmbito do ajuste</span>
                                     {([["dia", "Só este dia"], ["semana", "Segunda a sexta"], ["todos", "Todos os dias"]] as Array<[CascadeScope, string]>).map(([scope, label]) => (
                                       <button key={scope} type="button" aria-pressed={cascade.scope === scope} onClick={() => changeCascadeScope(scope)} className={`min-h-11 rounded-xl border px-3 py-2 text-sm font-semibold ${cascade.scope === scope ? "border-klasse-gold bg-muted text-foreground" : "bg-card border-border text-muted-foreground"}`}>{label}</button>
                                     ))}
                                   </div>
                                   {cascade.result.error
                                     ? <p role="alert" className="text-sm text-destructive">{cascade.result.error}</p>
                                     : <details className="rounded-lg bg-muted p-2 text-sm"><summary className="cursor-pointer font-medium">{cascade.result.changes.length} {cascade.result.changes.length===1?"tempo vai mudar":"tempos vão mudar"}</summary><div className="max-h-40 overflow-y-auto p-2">
                                         {cascade.result.changes.map((c) => (
                                           <div key={c.id} className="flex flex-wrap justify-between gap-2 py-0.5">
                                             <span>{DIAS.find((d) => d.id === c.dia_semana)?.label} · {c.is_intervalo ? "Intervalo" : `${c.ordem}º tempo`}</span>
                                             <span className="tabular-nums">{c.antes.inicio}–{c.antes.fim} → <strong>{c.depois.inicio}–{c.depois.fim}</strong></span>
                                           </div>
                                         ))}
                                       </div></details>}
                                   {cascade.result.warnings.map((w) => <p key={w} role="status" className="text-sm text-muted-foreground">{w}</p>)}
                                   <button type="button" disabled={Boolean(cascade.result.error) || !cascade.result.changes.length} onClick={applyCascade} className="min-h-11 rounded-lg bg-klasse-gold px-3 text-sm font-semibold text-klasse-gold-900 disabled:opacity-40">Aplicar recálculo</button>
                                 </div>}
                               </div>}
                             </div>;
                           })}
                        </div>
                     )}
                  </div>
               </div>
            )}
         </div>
      </div>
    </div>
  );
}

// --- FORMULÁRIO DE TEMPLATE PARTILHADO ---
// Um só formulário/prévia de estrutura da semana: consumido pelo gerador
// deste editor (dias vazios) e pelo StepSlots (turno ainda sem tempos).
// Cada sítio mantém os seus valores iniciais e a sua guarda de aplicação.
export type TurnoTemplateConfig = {
  inicio: string;
  aulas: number;
  minutos: number;
  pausaApos: number;
  pausaMinutos: number;
  intervaloEntre: number;
};

const TEMPLATE_FIELDS = [
  { key: "aulas", label: "Aulas por dia", min: 1, max: 16 },
  { key: "minutos", label: "Minutos por aula", min: 15, max: 120 },
  { key: "intervaloEntre", label: "Pausa entre aulas (min)", min: 0, max: 30 },
  { key: "pausaApos", label: "Intervalo após a aula", min: 0, max: 15 },
  { key: "pausaMinutos", label: "Duração do intervalo", min: 0, max: 120 },
] as const;

export function TurnoTemplateForm({ turno, config, onConfigChange, dias, onDiasChange, diasMode, semanaSingleDay, title, note, submitLabel, submitting = false, disabled = false, onSubmit, onCancel }: {
  turno: string;
  config: TurnoTemplateConfig;
  onConfigChange: (config: TurnoTemplateConfig) => void;
  dias: number[];
  onDiasChange: (dias: number[]) => void;
  diasMode: "dias" | "semana";
  semanaSingleDay?: number;
  title?: string;
  note?: string;
  submitLabel: string;
  submitting?: boolean;
  disabled?: boolean;
  onSubmit: (result: ReturnType<typeof buildTurnoTemplate>) => void;
  onCancel?: () => void;
}) {
  let result: ReturnType<typeof buildTurnoTemplate> | null = null;
  let failure = "";
  try { result = buildTurnoTemplate({ ...config, turno, dias }); }
  catch (e) { failure = e instanceof Error ? e.message : "Verifique a configuração."; }
  return <form className="space-y-4 rounded-xl border border-border bg-card p-4" onSubmit={(e) => { e.preventDefault(); if (result) onSubmit(result); }}>
    {title && <div><h3 className="text-base font-semibold">{title}</h3></div>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
      <label className="text-sm">Início<input type="time" required value={config.inicio} onChange={(e) => onConfigChange({ ...config, inicio: e.target.value })} className="mt-1 block min-h-11 w-full rounded-xl border border-border bg-card p-2" /></label>
      {TEMPLATE_FIELDS.map((field) => <label key={field.key} className="text-sm">{field.label}<input type="number" required min={field.min} max={field.max} value={config[field.key]} onChange={(e) => onConfigChange({ ...config, [field.key]: Number(e.target.value) })} className="mt-1 block min-h-11 w-full rounded-xl border border-border bg-card p-2" /></label>)}
    </div>
    {diasMode === "dias"
      ? <div className="flex flex-wrap gap-3">{DIAS.map((d) => <label key={d.id} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={dias.includes(d.id)} onChange={(e) => onDiasChange(e.target.checked ? [...dias, d.id].sort() : dias.filter((x) => x !== d.id))} />{d.label}</label>)}</div>
      : <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={dias.length === 5} onChange={(e) => onDiasChange(e.target.checked ? [1, 2, 3, 4, 5] : [semanaSingleDay ?? dias[0] ?? 1])} /> Segunda a sexta (somente dias vazios)</label>}
    {failure
      ? <p role="alert" className="text-sm text-destructive">{failure}</p>
      : <div className="rounded-xl bg-muted p-3 text-sm"><p className="mb-2 font-semibold">Prévia · {result?.items.length} registos</p>{result?.preview.map((row) => <div key={row.ordem} className="flex justify-between gap-2"><span>{row.is_intervalo ? "Intervalo" : row.ordem + "º tempo"}</span><span className="tabular-nums">{row.inicio} – {row.fim}</span></div>)}</div>}
    {note && <p className="text-xs text-muted-foreground">{note}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      {onCancel && <Button type="button" variant="outline" className="min-h-11" onClick={onCancel}>Cancelar</Button>}
      <Button type="submit" tone="gold" loading={submitting} disabled={!result || submitting || disabled} className="min-h-11">{submitLabel}</Button>
    </div>
  </form>;
}

function GeradorPanel({ turno, dia, onGenerate, onCancel }: { turno: string; dia: number; onGenerate: (slots: HorarioSlot[]) => void; onCancel: () => void }) {
  const [config, setConfig] = useState<TurnoTemplateConfig>({ inicio: turno === "tarde" ? "13:00" : turno === "noite" ? "18:00" : "07:30", aulas: 6, minutos: 45, pausaApos: 3, pausaMinutos: 20, intervaloEntre: 0 });
  const [dias, setDias] = useState<number[]>([dia]);
  return <TurnoTemplateForm
    turno={turno}
    config={config}
    onConfigChange={setConfig}
    dias={dias}
    onDiasChange={setDias}
    diasMode="semana"
    semanaSingleDay={dia}
    title="Gerar tempos para dias vazios"
    submitLabel="Preparar tempos"
    onCancel={onCancel}
    onSubmit={(result) => onGenerate(result.items.map((item) => ({ ...item, id: crypto.randomUUID() })))}
  />;
}

