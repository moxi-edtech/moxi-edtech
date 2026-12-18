"use client";

import { useMemo, useState } from "react";
import {
  Clock, Plus, Trash2, Coffee, Sun, Moon, Sunset,
  Save, Wand2, ArrowRight, Settings2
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
  persistedIds?: ReadonlySet<string>;
};

export function SlotsConfig({ value, onChange, onSave, initialTurno = "matinal", persistedIds }: SlotsConfigProps) {
  const { success, warning } = useToast();
  const [activeTurno, setActiveTurno] = useState(initialTurno);
  const [activeDia, setActiveDia] = useState(1);
  const [showGenerator, setShowGenerator] = useState(false); // Esconde o gerador por padrão
  const [editingId, setEditingId] = useState<string | null>(null);
  const [cascade, setCascade] = useState<{ slotId: string; change: { inicio?: string; fim?: string }; scope: CascadeScope; result: CascadeResult } | null>(null);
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
    const scope = cascade?.slotId === id ? cascade.scope : "semana";
    setCascade({ slotId: id, change, scope, result: cascadeSlots(value, id, change, scope) });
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

      {/* HEADER & CONTROLS */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-card p-4 rounded-xl border border-border">
        <div>
           <h1 className="text-base font-semibold text-foreground">Tempos por dia</h1>
           <p className="text-muted-foreground text-sm mt-1">Edite os tempos existentes ou acrescente novos tempos.</p>
        </div>

        <div className="flex items-center gap-3">
             <button
                onClick={() => setShowGenerator(!showGenerator)}
                className={`flex min-h-11 items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm transition-all
                   ${showGenerator
                      ? "bg-muted text-foreground"
                      : "bg-card border border-border text-foreground hover:border-amber"
                   }
                `}
             >
                <Wand2 className="w-4 h-4 text-klasse-gold-900 dark:text-klasse-gold-300" />
                {showGenerator ? "Fechar Gerador" : "Gerar dias vazios"}
             </button>

             <button
                onClick={onSave}
                className="flex min-h-11 items-center gap-2 px-6 py-2.5 rounded-xl bg-amber text-foreground font-bold text-sm shadow-sm hover:brightness-110 active:scale-95 transition-all"
             >
                <Save className="w-4 h-4" />
                Guardar alterações
             </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">

         {/* SIDEBAR: SELETORES */}
         <div className="md:col-span-3 space-y-3">
            {/* Turnos */}
            <div className="bg-card rounded-xl border border-border p-2 shadow-sm space-y-1">
               <span className="text-xs font-bold text-muted-foreground uppercase tracking-widest px-3 py-2 block">Turno</span>
               {TURNOS.map(t => (
                  <button
                    key={t.id}
                    aria-pressed={activeTurno === t.id}
                    onClick={() => {setActiveTurno(t.id);setEditingId(null);setShowGenerator(false)}}
                    className={`w-full flex items-center gap-3 px-3 py-3 rounded-xl text-sm font-semibold transition-all
                       ${activeTurno === t.id
                          ? "bg-klasse-gold text-klasse-gold-900 shadow-sm"
                          : "text-muted-foreground hover:bg-muted"
                       }
                    `}
                  >
                     <t.icon className={`w-4 h-4 ${activeTurno === t.id ? "text-klasse-gold-900 dark:text-klasse-gold-300" : "text-muted-foreground"}`} />
                     {t.label}
                  </button>
               ))}
            </div>

            {/* Dias */}
            <div className="bg-card rounded-xl border border-border p-4 shadow-sm">
                <span className="text-xs font-bold text-muted-foreground uppercase tracking-widest block mb-3">Dia da Semana</span>
                <div className="grid grid-cols-3 gap-2">
                   {DIAS.map(d => (
                      <button
                         key={d.id}
                         aria-pressed={activeDia === d.id}
                         onClick={() => {setActiveDia(d.id);setEditingId(null);setShowGenerator(false)}}
                         className={`min-h-11 py-2 rounded-xl text-sm font-bold transition-all border
                            ${activeDia === d.id
                               ? "bg-amber border-amber text-foreground"
                               : "bg-card border-border text-muted-foreground hover:border-border"
                            }
                         `}
                      >
                         {d.short}
                      </button>
                   ))}
                </div>
            </div>
         </div>

         {/* MAIN: TIMELINE */}
         <div className="md:col-span-9">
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
                              {currentSlots.length} tempos configurados
                           </p>
                        </div>
                     </div>
                     <div className="flex flex-wrap items-center gap-2">
                       <button type="button" onClick={handleAddSlot} className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-klasse-gold-900 dark:text-klasse-gold-300 hover:underline">
                          <Plus className="w-4 h-4" /> Adicionar tempo
                       </button>
                       <button type="button" onClick={handleAddWeekdays} className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-klasse-gold-900 dark:text-klasse-gold-300 hover:underline">
                          <Plus className="w-4 h-4" /> Adicionar a segunda–sexta
                       </button>
                     </div>
                  </div>

                  {cascade && (
                    <div className="border-b border-border p-3 space-y-3" role="region" aria-label="Recálculo dos tempos">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold">Recalcular os tempos seguintes</span>
                        {([["dia", "Só este dia"], ["semana", "Segunda a sexta"], ["todos", "Todos os dias"]] as Array<[CascadeScope, string]>).map(([scope, label]) => (
                          <button key={scope} type="button" aria-pressed={cascade.scope === scope} onClick={() => changeCascadeScope(scope)} className={`min-h-11 rounded-xl border px-3 py-2 text-sm font-semibold ${cascade.scope === scope ? "bg-amber border-amber text-foreground" : "bg-card border-border text-muted-foreground"}`}>{label}</button>
                        ))}
                      </div>
                      {cascade.result.error
                        ? <p role="alert" className="text-sm text-destructive">{cascade.result.error}</p>
                        : <div className="max-h-48 overflow-y-auto rounded-xl bg-muted p-3 text-sm">
                            {cascade.result.changes.map((c) => (
                              <div key={c.id} className="flex flex-wrap justify-between gap-2 py-0.5">
                                <span>{DIAS.find((d) => d.id === c.dia_semana)?.label} · {c.is_intervalo ? "Intervalo" : `${c.ordem}º tempo`}</span>
                                <span className="tabular-nums">{c.antes.inicio}–{c.antes.fim} → <strong>{c.depois.inicio}–{c.depois.fim}</strong></span>
                              </div>
                            ))}
                          </div>}
                      {cascade.result.warnings.map((w) => <p key={w} role="status" className="text-sm text-muted-foreground">{w}</p>)}
                      <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={Boolean(cascade.result.error) || !cascade.result.changes.length} onClick={applyCascade} className="min-h-11 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-bold text-klasse-gold-900 disabled:opacity-40">Aplicar recálculo</button>
                        <button type="button" onClick={applySingle} className="min-h-11 rounded-xl border border-border px-4 py-2 text-sm font-semibold">Só este tempo</button>
                        <button type="button" onClick={() => setCascade(null)} className="min-h-11 rounded-xl px-4 py-2 text-sm font-semibold text-muted-foreground">Cancelar</button>
                      </div>
                    </div>
                  )}
                  {undoSnapshot && !cascade && (
                    <div className="border-b border-border p-3">
                      <button type="button" onClick={() => { onChange(undoSnapshot); setUndoSnapshot(null); }} className="min-h-11 text-sm font-bold text-klasse-gold-900 dark:text-klasse-gold-300 hover:underline">Desfazer recálculo</button>
                    </div>
                  )}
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
                        <div className="space-y-2">
                           {currentSlots.map((slot: any, index: number) => (
                           <div key={slot.id} className="relative group">
                                 <div className={`
                                    flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border
                                    ${slot.is_intervalo
                                       ? "bg-muted/40 border-border"
                                       : "bg-card border-border"
                                    }
                                    ${slotIssues.invalid.has(slot.id) || slotIssues.overlap.has(slot.id)
                                       ? "border-rose-300 bg-rose-50/40"
                                       : ""
                                    }
                                 `}>
                                    {editingId === slot.id ? (
                                      <div className="grid flex-1 gap-3 sm:grid-cols-[1fr_120px_120px_auto] sm:items-end">
                                        <label className="text-xs font-medium text-muted-foreground">Tipo
                                          <select value={slot.is_intervalo ? "intervalo" : "aula"} onChange={event=>updateSlot(slot.id,{is_intervalo:event.target.value==="intervalo"})} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm"><option value="aula">Aula</option><option value="intervalo">Intervalo</option></select>
                                        </label>
                                        <label className="text-xs font-bold text-muted-foreground">Início
                                          <input type="time" value={(cascade && cascade.slotId === slot.id ? cascade.change.inicio : undefined) || slot.inicio.slice(0, 5)} onChange={(event) => proposeCascade(slot.id, { inicio: event.target.value })} className="mt-1 min-h-11 w-full rounded-xl border border-border px-3 py-2 text-sm" />
                                        </label>
                                        <label className="text-xs font-bold text-muted-foreground">Fim
                                          <input type="time" value={(cascade && cascade.slotId === slot.id ? cascade.change.fim : undefined) || slot.fim.slice(0, 5)} onChange={(event) => proposeCascade(slot.id, { fim: event.target.value })} className="mt-1 min-h-11 w-full rounded-xl border border-border px-3 py-2 text-sm" />
                                        </label>
                                        <button type="button" onClick={() => setEditingId(null)} className="min-h-11 rounded-xl bg-klasse-gold px-3 py-2 text-sm font-bold text-klasse-gold-900 hover:brightness-95">Concluir</button>
                                      </div>
                                    ) : <div className="flex min-w-0 flex-1 items-center gap-3">
                                       <div className={`
                                          flex flex-col items-center justify-center w-12 h-12 rounded-xl border
                                          ${slot.is_intervalo ? "bg-card border-amber-200 text-klasse-gold-900 dark:text-klasse-gold-300-600" : "bg-muted border-border text-foreground"}
                                       `}>
                                          {slot.is_intervalo ? (
                                             <Coffee className="w-5 h-5" />
                                          ) : (
                                             <span className="font-bold text-lg">{index + 1}º</span>
                                          )}
                                       </div>

                                       <div>
                                          <div className="text-sm font-bold text-foreground">
                                             {slot.nome || (slot.is_intervalo ? "Intervalo" : `${index + 1}º Aula`)}
                                          </div>
                                          <div className="flex items-center gap-2 mt-1">
                                             <div className="px-2 py-0.5 bg-muted rounded text-xs font-mono font-medium text-muted-foreground">
                                                {slot.inicio}
                                             </div>
                                             <ArrowRight className="w-3 h-3 text-muted-foreground" />
                                             <div className="px-2 py-0.5 bg-muted rounded text-xs font-mono font-medium text-muted-foreground">
                                                {slot.fim}
                                             </div>
                                             {slotIssues.invalid.has(slot.id) && (
                                                <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700">
                                                   Horário inválido
                                                </span>
                                             )}
                                             {!slotIssues.invalid.has(slot.id) && slotIssues.overlap.has(slot.id) && (
                                                <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700">
                                                   Sobreposição
                                                </span>
                                             )}
                                          </div>
                                      </div>
                                    </div>}

                                    <div className="flex items-center gap-2 flex-wrap">
                                        <button type="button" onClick={() => setEditingId(editingId === slot.id ? null : slot.id)} className="inline-flex min-h-11 items-center gap-1 px-3 py-2 text-sm text-muted-foreground hover:bg-muted rounded-xl" aria-label="Editar tempo">
                                            <Settings2 className="w-4 h-4" /> Editar
                                        </button>
                                        <button
                                          type="button"
                                          disabled={persistedIds?.has(slot.id)}
                                          onClick={() => handleRemove(slot.id)}
                                          title={persistedIds?.has(slot.id) ? "Não é possível remover um tempo guardado." : "Remover novo tempo"}
                                          className="inline-flex min-h-11 items-center gap-1 px-3 py-2 text-sm text-destructive rounded-xl disabled:opacity-40"
                                        >
                                            <Trash2 className="w-4 h-4" /> Remover
                                        </button>
                                    </div>
                                 </div>
                              </div>
                           ))}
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
