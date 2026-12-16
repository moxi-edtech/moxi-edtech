"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { Plus, Wand2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { buildTurnoTemplate } from "@/lib/horarios/turno-template";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";
import { SlotsConfig, type HorarioSlot } from "@/components/escola/horarios/SlotsConfig";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from "@/components/ui/dialog";

interface Slot {
  id: string;
  dia_semana: number;
  turno_id: string;
  inicio: string;
  fim: string;
  ordem: number;
  is_intervalo?: boolean;
}

interface StepSlotsProps {
  escolaId: string;
  onComplete: () => void;
  initialTurno?: string | null;
  onBusyChange?: (busy:boolean)=>void;
}

const TURNOS = [
  { id: "matinal", label: "Manhã" },
  { id: "tarde", label: "Tarde" },
  { id: "noite", label: "Noite" },
];

const DIAS = [
  { id: 1, label: "Segunda" },
  { id: 2, label: "Terça" },
  { id: 3, label: "Quarta" },
  { id: 4, label: "Quinta" },
  { id: 5, label: "Sexta" },
];

type SlotApiError = { error?: string; detail?: { inicio?: string; fim?: string; conflicting_with?: { inicio?: string; fim?: string } } };
type SlotPayload = Omit<Slot, "id">;

function formatSlotSaveError(json: SlotApiError) {
  if (json?.error === "SLOT_TEMPORAL_CONFLICT") {
    const detail = json?.detail;
    const current = detail?.inicio && detail?.fim ? `${detail.inicio}-${detail.fim}` : "um dos tempos";
    const other = detail?.conflicting_with?.inicio && detail?.conflicting_with?.fim
      ? `${detail.conflicting_with.inicio}-${detail.conflicting_with.fim}`
      : "outro tempo";
    return `Conflito de horário: ${current} sobrepõe ${other}. Ajuste os tempos antes de salvar.`;
  }
  if (json?.error === "SLOT_TIME_RANGE_INVALID") {
    return "Horário inválido: a hora de início deve ser anterior à hora de fim.";
  }
  return json?.error || "Não foi possível guardar os tempos.";
}

function toMinutes(value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

export function StepSlots({ escolaId, onComplete, initialTurno, onBusyChange }: StepSlotsProps) {
  const { online } = useOfflineStatus();
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTurno, setActiveTurno] = useState(initialTurno || "matinal");
  const [templateOpen,setTemplateOpen] = useState(false);
  const [template,setTemplate] = useState({inicio:initialTurno==="tarde"?"13:00":initialTurno==="noite"?"18:00":"07:00",aulas:6,minutos:45,pausaApos:3,pausaMinutos:15,intervaloEntre:5,dias:[1,2,3,4,5]});
  const [loadError,setLoadError] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [advancedOpen,setAdvancedOpen]=useState(false);
  const [advancedSlots,setAdvancedSlots]=useState<HorarioSlot[]>([]);
  const [advancedError,setAdvancedError]=useState<string|null>(null);
  const confirm=useConfirm();
  const { success, error } = useToast();

  const [newSlot, setNewSlot] = useState({
    inicio: "07:15",
    fim: "08:05",
    is_intervalo: false,
    ordem: 1
  });
  const [savingSlot, setSavingSlot] = useState(false);
  const mutation = useRef(false);

  const turnSlots = slots.filter(slot=>slot.turno_id===activeTurno);
  const firstDay = Math.min(...turnSlots.map(slot=>slot.dia_semana));
  const activeSlots = turnSlots.filter(slot=>slot.dia_semana===firstDay).sort((a,b)=>a.ordem-b.ordem);
  let generated: ReturnType<typeof buildTurnoTemplate> | null = null;
  let templateError: string | null = null;
  try {generated=buildTurnoTemplate({...template,turno:activeTurno});} catch(e){templateError=e instanceof Error?e.message:"Configuração inválida";}
  const localConflicts = activeSlots.flatMap((slot, index) => activeSlots.slice(index + 1).filter((other) => toMinutes(slot.inicio) < toMinutes(other.fim) && toMinutes(other.inicio) < toMinutes(slot.fim)).map((other) => `${slot.ordem}º tempo (${slot.inicio}-${slot.fim}) sobrepõe o ${other.ordem}º (${other.inicio}-${other.fim})`));
  const newSlotConflict = activeSlots.find((slot) => toMinutes(newSlot.inicio) < toMinutes(slot.fim) && toMinutes(slot.inicio) < toMinutes(newSlot.fim));
  const newSlotInvalid = toMinutes(newSlot.inicio) >= toMinutes(newSlot.fim);

  const fetchSlots = useCallback(async (signal?: AbortSignal): Promise<Slot[]> => {
    setLoading(true);setLoadError(false);
    try {
      const res = await fetch(`/api/escolas/${escolaId}/horarios/slots`, { cache: "no-store", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000) });
      const json = await res.json();
      if (!res.ok || json.ok !== true || !Array.isArray(json.items)) throw new Error(json.error||"Não foi possível carregar os tempos");
      const items: Slot[] = json.items.map((slot: HorarioSlot) => ({ ...slot, is_intervalo: slot.is_intervalo ?? false }));
      if (!signal?.aborted) setSlots(items);
      return items;
    } catch (e) {
      if (!signal?.aborted) setLoadError(true);
      throw e;
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [escolaId]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchSlots(controller.signal).catch(() => {});
    return () => controller.abort();
  }, [fetchSlots]);

  const verifySaved = async (expected: Array<Omit<Slot, "id"> & {id?: string}>) => {
    const actual = await fetchSlots();
    if (!expected.every(wanted => actual.some(row => (!wanted.id || row.id === wanted.id || !slots.some(old => old.id === wanted.id)) && row.turno_id === wanted.turno_id && row.dia_semana === wanted.dia_semana && row.ordem === wanted.ordem && row.inicio.slice(0,5) === wanted.inicio.slice(0,5) && row.fim.slice(0,5) === wanted.fim.slice(0,5) && Boolean(row.is_intervalo) === Boolean(wanted.is_intervalo)))) {
      setLoadError(true); throw new Error("A gravação não foi confirmada. Actualize os tempos antes de repetir.");
    }
  };

  const openAdvanced=()=>{
    if(loading||loadError||savingSlot||!online)return;
    setAdvancedSlots(slots.map(slot=>({...slot})));setAdvancedError(null);setAdvancedOpen(true);
  };
  const advancedDirty=JSON.stringify(advancedSlots)!==JSON.stringify(slots);
  const closeAdvanced=async()=>{
    if(savingSlot)return;
    if(advancedDirty&&!(await confirm({title:"Alterações por guardar",message:"Pretende fechar sem guardar a estrutura dos tempos?",confirmLabel:"Fechar sem guardar"})))return;
    setAdvancedOpen(false);
  };
  const saveAdvanced=async()=>{
    if(mutation.current||savingSlot||!advancedDirty)return;
    if(!online){setAdvancedError("Sem ligação. Volte a ligar-se para guardar os tempos.");return;}
    const originalIds=new Set(slots.map(s=>s.id));
    const updatedIds=new Set(advancedSlots.map(s=>s.id));
    // The existing endpoint is an upsert, not a deletion API. Never advertise a
    // successful removal or regenerate existing IDs behind published schedules.
    if(slots.some(s=>!updatedIds.has(s.id))){
      setAdvancedError("Não é possível remover tempos guardados nesta página.");
      return;
    }
    const normalize=(value:string)=>value.slice(0,5);
    const originalById=new Map(slots.map(slot=>[slot.id,slot]));
    const changed=advancedSlots.filter(slot=>{
      const prev=originalById.get(slot.id);
      return !prev||prev.turno_id!==slot.turno_id||prev.dia_semana!==slot.dia_semana||prev.ordem!==slot.ordem||normalize(prev.inicio)!==normalize(slot.inicio)||normalize(prev.fim)!==normalize(slot.fim)||Boolean(prev.is_intervalo)!==Boolean(slot.is_intervalo);
    }).map(slot => ({ ...slot, is_intervalo: slot.is_intervalo ?? false }));
    if(!changed.length){setAdvancedOpen(false);return;}
    mutation.current=true;setSavingSlot(true);onBusyChange?.(true);setAdvancedError(null);
    try{
      if(changed.some(slot=>originalIds.has(slot.id))){
        const accepted=await confirm({title:"Alterar tempos existentes?",message:"Esta alteração afecta os horários das turmas deste turno.",confirmLabel:"Guardar tempos"});
        if(!accepted)return;
      }
      const res=await fetch(`/api/escolas/${escolaId}/horarios/slots`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({slots:changed})});
      const json=await res.json().catch(()=>({}));
      if(!res.ok||!json.ok){setAdvancedError(formatSlotSaveError(json));return;}
      await verifySaved(changed);success("Estrutura de tempos guardada.");setAdvancedOpen(false);
    }catch(e){setAdvancedError(e instanceof Error?e.message:"Falha ao guardar os tempos.");}
    finally{mutation.current=false;setSavingSlot(false);onBusyChange?.(false);}
  };

  const handleAutoGenerate = async () => {
    if (mutation.current || loading || loadError || savingSlot || !online || turnSlots.length || !generated) return;
    mutation.current=true;setSavingSlot(true); onBusyChange?.(true);
    try {
      const res=await fetch(`/api/escolas/${escolaId}/horarios/slots`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({slots:generated.items})});
      const json=await res.json().catch(()=>({}));
      if(!res.ok||!json.ok){error(formatSlotSaveError(json));return;}
      await verifySaved(generated.items);
      success("Tempos configurados", "A estrutura foi guardada para os dias seleccionados.");
      setTemplateOpen(false);
    }catch{error("Erro na rede. Não foi possível confirmar a gravação.");}finally{mutation.current=false;setSavingSlot(false); onBusyChange?.(false);}
  };

  const handleAddSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if(mutation.current||loading||loadError||savingSlot||!online||newSlotInvalid||newSlotConflict||localConflicts.length)return;
    mutation.current=true;setSavingSlot(true); onBusyChange?.(true);

    // Adiciona para todos os dias da semana para simplificar o Wizard
    const payload = DIAS.map(dia => ({
      ...newSlot,
      turno_id: activeTurno,
      dia_semana: dia.id
    }));

    try {
      const res = await fetch(`/api/escolas/${escolaId}/horarios/slots`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slots: payload }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        await verifySaved(payload);
        success("Tempo adicionado!");
        setShowAddModal(false);
      } else {
        error(formatSlotSaveError(json));
      }
    } catch (_e) {
      error("Erro na rede.");
    } finally {
      mutation.current=false;setSavingSlot(false); onBusyChange?.(false);
    }
  };

  return (
    <div className="space-y-4">
      {!online && <p role="status" className="rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground">Sem ligação. Os tempos só podem ser alterados online.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">Tempos de aula</h2>
          <p className="text-sm text-muted-foreground">Defina o início, fim e intervalos de cada turno.</p>
        </div>
        <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={loading||loadError||savingSlot||!online} onClick={openAdvanced}>Editar tempos por dia</Button><Button
          tone="gold"
          variant="outline"
          onClick={() => {setNewSlot(v=>({...v,ordem:Math.max(0,...turnSlots.map(s=>s.ordem))+1}));setShowAddModal(true)}}
          disabled={loading||loadError||savingSlot||!online}
          className="gap-2"
        >
          <Plus className="w-4 h-4" /> Adicionar tempo
        </Button></div>
      </div>

      <div className="bg-card rounded-xl border border-border overflow-hidden">
        <div className="flex border-b border-border p-2 gap-2 bg-muted/50">
          {TURNOS.map(t => (
            <button
              key={t.id}
              disabled={savingSlot}
              onClick={() => {setActiveTurno(t.id);setTemplateOpen(false);setTemplate(v=>({...v,inicio:t.id==="tarde"?"13:00":t.id==="noite"?"18:00":"07:00"}));}}
              aria-pressed={activeTurno === t.id}
              className={`flex-1 py-2 px-2 rounded-xl text-sm font-semibold transition-all ${
                activeTurno === t.id
                  ? "bg-card text-foreground ring-1 ring-border"
                  : "text-muted-foreground hover:text-muted-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-3 sm:p-4">
          {loadError ? <div role="alert" className="text-sm text-red-700">Não foi possível carregar os tempos. <button type="button" onClick={()=>void fetchSlots().catch(()=>{})} className="underline">Tentar novamente</button></div> : loading ? (
            <div className="space-y-4">
              {[1, 2, 3].map(i => <div key={i} className="h-12 w-full rounded-xl bg-muted animate-pulse" />)}
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium text-foreground">{turnSlots.length ? "Tempos de " + (["", "segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"][firstDay] || "referência") : "Turno sem tempos"}{turnSlots.length > 0 && <span className="ml-2 text-xs text-muted-foreground">· consulte os restantes dias na edição</span>}</h3>
                {!turnSlots.length&&<Button variant="outline" size="sm" onClick={()=>setTemplateOpen(true)} disabled={savingSlot||!online} className="gap-2"><Wand2 className="h-4 w-4"/> Configurar semana</Button>}
              </div>

              {templateOpen&&!turnSlots.length&&<form className="space-y-4 rounded-xl border border-border bg-card p-4" onSubmit={e=>{e.preventDefault();void handleAutoGenerate()}}>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                  <label className="text-sm">Início<input type="time" required value={template.inicio} onChange={e=>setTemplate(v=>({...v,inicio:e.target.value}))} className="mt-1 block w-full rounded-xl border border-border p-2"/></label>
                  {([{key:"aulas",label:"Aulas por dia",min:1,max:16},{key:"minutos",label:"Minutos por aula",min:15,max:120},{key:"intervaloEntre",label:"Pausa entre aulas (min)",min:0,max:30},{key:"pausaApos",label:"Intervalo após a aula",min:0,max:15},{key:"pausaMinutos",label:"Duração do intervalo",min:0,max:120}] as const).map(f=><label key={f.key} className="text-sm">{f.label}<input type="number" required min={f.min} max={f.max} value={template[f.key]} onChange={e=>setTemplate(v=>({...v,[f.key]:Number(e.target.value)}))} className="mt-1 block w-full rounded-xl border border-border p-2"/></label>)}
                </div>
                <div className="flex flex-wrap gap-3">{DIAS.map(d=><label key={d.id} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={template.dias.includes(d.id)} onChange={e=>setTemplate(v=>({...v,dias:e.target.checked?[...v.dias,d.id].sort():v.dias.filter(x=>x!==d.id)}))}/>{d.label}</label>)}</div>
                {templateError?<p role="alert" className="text-sm text-red-700">{templateError}</p>:<div className="rounded-xl bg-muted p-3 text-sm"><p className="mb-2 font-semibold">Prévia · {generated?.items.length} registos</p>{generated?.preview.map(p=><div key={p.ordem} className="flex justify-between gap-2"><span>{p.is_intervalo?"Intervalo":p.ordem+"º tempo"}</span><span>{p.inicio} – {p.fim}</span></div>)}</div>}
                <p className="text-xs text-muted-foreground">Aplique apenas a um turno ainda sem tempos. Os horários existentes não serão substituídos.</p>
                <Button type="submit" tone="gold" loading={savingSlot} disabled={!generated||savingSlot||!online}>Guardar estrutura do turno</Button>
              </form>}
              <div className="rounded-xl border border-border overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted/40 text-xs font-medium text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Ordem</th>
                      <th className="px-3 py-2">Início</th>
                      <th className="px-3 py-2">Fim</th>
                      <th className="px-3 py-2">Tipo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {activeSlots.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-10 text-center text-muted-foreground italic">
                          Nenhum horário definido para este turno.
                        </td>
                      </tr>
                    ) : (
                      activeSlots.map(s => (
                        <tr key={s.id} className="hover:bg-muted/50 transition-all">
                          <td className="px-3 py-2 font-bold text-foreground">{s.ordem}º Tempo</td>
                          <td className="px-3 py-2 font-medium text-muted-foreground">{s.inicio}</td>
                          <td className="px-3 py-2 font-medium text-muted-foreground">{s.fim}</td>
                          <td className="px-3 py-2">
                            <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${s.is_intervalo ? 'bg-muted text-muted-foreground' : 'bg-muted/40 text-foreground'}`}>
                              {s.is_intervalo ? 'Intervalo' : 'Aula'}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 flex justify-end"><Button type="button" tone="gold" onClick={onComplete} disabled={loading||loadError||savingSlot||!online||!turnSlots.some(s=>!s.is_intervalo)}>Concluir configuração</Button></div>
      {advancedOpen && <Dialog open={advancedOpen} onOpenChange={open=>{if(!open)void closeAdvanced()}}>
        <DialogContent closeButton={false} onInteractOutside={e=>e.preventDefault()} className="flex max-h-[86vh] w-[92vw] max-w-6xl flex-col gap-0 overflow-hidden rounded-xl bg-card p-0">
          <DialogHeader className="shrink-0 border-b border-border p-4 text-left"><div className="flex justify-between items-center gap-3"><div><DialogTitle>Editar tempos por dia</DialogTitle><DialogDescription>Altere os tempos e intervalos da estrutura semanal. As alterações só são enviadas ao guardar.</DialogDescription></div><Button variant="outline" disabled={savingSlot} onClick={()=>void closeAdvanced()}>Fechar</Button></div></DialogHeader>
          <div className="min-h-0 overflow-y-auto p-4">
            {advancedError&&<p role="alert" className="mb-3 rounded-xl border border-destructive/30 p-3 text-sm text-destructive">{advancedError}</p>}
            <fieldset disabled={savingSlot} aria-busy={savingSlot}><SlotsConfig value={advancedSlots} onChange={setAdvancedSlots} onSave={saveAdvanced} initialTurno={activeTurno} persistedIds={new Set(slots.map(s=>s.id))}/></fieldset>
          </div>
        </DialogContent>
      </Dialog>}
      <Dialog open={showAddModal} onOpenChange={open=>{if(!savingSlot)setShowAddModal(open)}}>
        <DialogContent className="sm:max-w-[400px] rounded-xl">
          <DialogHeader>
              <DialogTitle className="text-lg font-semibold text-foreground">Adicionar tempo</DialogTitle>
            <DialogDescription className="font-medium text-muted-foreground">
              O horário será aplicado de Segunda a Sexta no turno {TURNOS.find(t => t.id === activeTurno)?.label}.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleAddSlot} className="space-y-4 py-4">
            {(newSlotInvalid || newSlotConflict || localConflicts.length > 0) && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700"><div className="flex items-center gap-2 font-black"><AlertCircle className="h-4 w-4" /> Ajuste os conflitos antes de salvar</div>{newSlotInvalid && <p className="mt-1">A hora de início deve ser anterior à hora de fim.</p>}{newSlotConflict && <p className="mt-1">O novo tempo sobrepõe o {newSlotConflict.ordem}º tempo ({newSlotConflict.inicio}-{newSlotConflict.fim}).</p>}{localConflicts.map((conflict) => <p key={conflict} className="mt-1">{conflict}</p>)}</div>}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5 ml-1">Ordem (Posição)</label>
                <input
                  type="number"
                  required
                  min={1}
                  value={newSlot.ordem}
                  onChange={e => setNewSlot(v => ({ ...v, ordem: parseInt(e.target.value) }))}
                  className="w-full rounded-xl border border-border bg-muted/50 px-4 py-2.5 text-sm font-bold focus:border-amber focus:outline-none transition-all"
                />
              </div>
              <div className="flex items-end">
                <label className="flex items-center gap-2 cursor-pointer py-2.5">
                  <input
                    type="checkbox"
                    checked={newSlot.is_intervalo}
                    onChange={e => setNewSlot(v => ({ ...v, is_intervalo: e.target.checked }))}
                    className="w-5 h-5 rounded border-border text-amber focus:ring-amber"
                  />
                  <span className="text-xs font-bold text-foreground">É Intervalo?</span>
                </label>
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5 ml-1">Hora Início</label>
                <input
                  type="time"
                  required
                  value={newSlot.inicio}
                  onChange={e => setNewSlot(v => ({ ...v, inicio: e.target.value }))}
                  className="w-full rounded-xl border border-border bg-muted/50 px-4 py-2.5 text-sm font-bold focus:border-amber focus:outline-none transition-all"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5 ml-1">Hora Fim</label>
                <input
                  type="time"
                  required
                  value={newSlot.fim}
                  onChange={e => setNewSlot(v => ({ ...v, fim: e.target.value }))}
                  className="w-full rounded-xl border border-border bg-muted/50 px-4 py-2.5 text-sm font-bold focus:border-amber focus:outline-none transition-all"
                />
              </div>
            </div>

            <DialogFooter className="mt-6">
              <Button type="button" disabled={savingSlot} variant="ghost" onClick={() => setShowAddModal(false)} className="font-bold">Cancelar</Button>
              <Button type="submit" tone="gold" loading={savingSlot} disabled={!online || newSlotInvalid || Boolean(newSlotConflict) || localConflicts.length > 0} className="font-black px-8">Guardar tempo</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
