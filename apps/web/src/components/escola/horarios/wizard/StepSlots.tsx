"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { Wand2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";
import { SlotsConfig, TurnoTemplateForm, type HorarioSlot } from "@/components/escola/horarios/SlotsConfig";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription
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
  initialDay?: number;
  initialSlotId?: string;
  standaloneEditor?: boolean;
  onBusyChange?: (busy:boolean)=>void;
}

const TURNOS = [
  { id: "matinal", label: "Manhã" },
  { id: "tarde", label: "Tarde" },
  { id: "noite", label: "Noite" },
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

export function StepSlots({ escolaId, onComplete, initialTurno, initialDay, initialSlotId, standaloneEditor=false, onBusyChange }: StepSlotsProps) {
  const { online } = useOfflineStatus();
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTurno, setActiveTurno] = useState(initialTurno || "matinal");
  const [templateOpen,setTemplateOpen] = useState(false);
  const [template,setTemplate] = useState({inicio:initialTurno==="tarde"?"13:00":initialTurno==="noite"?"18:00":"07:00",aulas:6,minutos:45,pausaApos:3,pausaMinutos:15,intervaloEntre:5,dias:[1,2,3,4,5]});
  const [loadError,setLoadError] = useState(false);
  const [loadMessage,setLoadMessage] = useState("");
  const [advancedOpen,setAdvancedOpen]=useState(false);
  const [advancedSlots,setAdvancedSlots]=useState<HorarioSlot[]>([]);
  const [advancedError,setAdvancedError]=useState<string|null>(null);
  const confirm=useConfirm();
  const { success, error } = useToast();

  const [savingSlot, setSavingSlot] = useState(false);
  const mutation = useRef(false);

  const turnSlots = slots.filter(slot=>slot.turno_id===activeTurno);
  const firstDay = Math.min(...turnSlots.map(slot=>slot.dia_semana));
  const activeSlots = turnSlots.filter(slot=>slot.dia_semana===firstDay).sort((a,b)=>a.ordem-b.ordem);

  const fetchSlots = useCallback(async (signal?: AbortSignal): Promise<Slot[]> => {
    setLoading(true);setLoadError(false);setLoadMessage("");
    try {
      const res = await fetch(`/api/escolas/${escolaId}/horarios/slots`, { cache: "no-store", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000) });
      const json = await res.json();
      if (!res.ok || json.ok !== true || !Array.isArray(json.items)) throw new Error(json.error||"Não foi possível carregar os tempos");
      const items: Slot[] = json.items.map((slot: HorarioSlot) => ({ ...slot, is_intervalo: slot.is_intervalo ?? false }));
      if (!signal?.aborted) setSlots(items);
      return items;
    } catch (e) {
      if (!signal?.aborted) {setLoadError(true);setLoadMessage(e instanceof Error ? e.message : "Não foi possível carregar os tempos.");}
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

  const verifySaved = async (expected: Array<Omit<Slot, "id"> & {id?: string}>, idMap: Record<string,string> = {}) => {
    const actual = await fetchSlots();
    if (!expected.every(wanted => actual.some(row => (!wanted.id || row.id === (idMap[wanted.id] ?? wanted.id) || !slots.some(old => old.id === wanted.id)) && row.turno_id === wanted.turno_id && row.dia_semana === wanted.dia_semana && row.ordem === wanted.ordem && row.inicio.slice(0,5) === wanted.inicio.slice(0,5) && row.fim.slice(0,5) === wanted.fim.slice(0,5) && Boolean(row.is_intervalo) === Boolean(wanted.is_intervalo)))) {
      setLoadError(true); throw new Error("A gravação não foi confirmada. Actualize os tempos antes de repetir.");
    }
  };

  const openedTarget=useRef(false);
  const openAdvanced=useCallback(()=>{
    if(loading||loadError||savingSlot||!online)return;
    setAdvancedSlots(slots.map(slot=>({...slot})));setAdvancedError(null);setAdvancedOpen(true);
    return true;
  },[loading,loadError,savingSlot,online,slots]);
  useEffect(()=>{
    if((initialDay==null&&!standaloneEditor)||openedTarget.current)return;
    if(openAdvanced())openedTarget.current=true;
  },[initialDay,standaloneEditor,openAdvanced]);
  const advancedDirty=JSON.stringify(advancedSlots)!==JSON.stringify(slots);
  const closeAdvanced=async()=>{
    if(savingSlot)return;
    if((advancedOpen||standaloneEditor)&&advancedDirty&&!(await confirm({title:"Alterações por guardar",message:"Pretende fechar sem guardar a estrutura dos tempos?",confirmLabel:"Fechar sem guardar"})))return;
    setAdvancedOpen(false);
    if(standaloneEditor)onComplete();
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
    let saved=false;
    try{
      if(changed.some(slot=>originalIds.has(slot.id))){
        const accepted=await confirm({title:"Alterar tempos existentes?",message:"Esta alteração afecta os horários das turmas deste turno.",confirmLabel:"Guardar tempos"});
        if(!accepted)return;
      }
      const previous=changed.flatMap(slot=>{const prev=originalById.get(slot.id);return prev?[prev]:[]});
      const res=await fetch(`/api/escolas/${escolaId}/horarios/slots`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({slots:changed.map(slot=>originalIds.has(slot.id)?slot:{...slot,id:undefined}),...(previous.length?{previous_slots:previous}:{})})});
      const json=await res.json().catch(()=>({}));
      if(!res.ok||!json.ok){setAdvancedError(formatSlotSaveError(json));return;}
      await verifySaved(changed,json.slot_id_map??{});saved=true;success("Estrutura de tempos guardada.");setAdvancedOpen(false);
    }catch(e){setAdvancedError(e instanceof Error?e.message:"Falha ao guardar os tempos.");}
    finally{mutation.current=false;setSavingSlot(false);onBusyChange?.(false);if(saved&&(initialDay!==undefined||standaloneEditor))onComplete();}
  };

  const handleAutoGenerate = async (items: SlotPayload[]) => {
    if (mutation.current || loading || loadError || savingSlot || !online || turnSlots.length || !items.length) return;
    mutation.current=true;setSavingSlot(true); onBusyChange?.(true);
    try {
      const res=await fetch(`/api/escolas/${escolaId}/horarios/slots`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({slots:items.map(item=>({...item,id:undefined}))})});
      const json=await res.json().catch(()=>({}));
      if(!res.ok||!json.ok){error(formatSlotSaveError(json));return;}
      await verifySaved(items);
      success("Tempos configurados", "A estrutura foi guardada para os dias seleccionados.");
      setTemplateOpen(false);
    }catch{error("Erro na rede. Não foi possível confirmar a gravação.");}finally{mutation.current=false;setSavingSlot(false); onBusyChange?.(false);}
  };

  return (
    <div className={standaloneEditor?undefined:"space-y-4"}>
      {!standaloneEditor&&<>
      {!online && <p role="status" className="rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground">Sem ligação. Os tempos só podem ser alterados online.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">Tempos de aula</h2>
          <p className="text-sm text-muted-foreground">Defina o início, fim e intervalos de cada turno.</p>
        </div>
        <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" className="min-h-11" disabled={loading||loadError||savingSlot||!online} onClick={openAdvanced}>Editar tempos por dia</Button></div>
      </div>

      <div className="bg-card rounded-xl border border-border overflow-hidden">
        <div className="flex border-b border-border p-2 gap-2 bg-muted/50">
          {TURNOS.map(t => (
            <button
              key={t.id}
              disabled={savingSlot}
              onClick={() => {setActiveTurno(t.id);setTemplateOpen(false);setTemplate(v=>({...v,inicio:t.id==="tarde"?"13:00":t.id==="noite"?"18:00":"07:00"}));}}
              aria-pressed={activeTurno === t.id}
              className={`min-h-11 flex-1 py-2 px-2 rounded-xl text-sm font-semibold transition-all ${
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
          {loadError ? <div role="alert" className="text-sm text-red-700">Não foi possível carregar os tempos. <button type="button" onClick={()=>void fetchSlots().catch(()=>{})} className="inline-flex min-h-11 items-center underline">Tentar novamente</button></div> : loading ? (
            <div className="space-y-4">
              {[1, 2, 3].map(i => <div key={i} className="h-12 w-full rounded-xl bg-muted animate-pulse" />)}
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium text-foreground">{turnSlots.length ? "Tempos de " + (["", "segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"][firstDay] || "referência") : "Turno sem tempos"}{turnSlots.length > 0 && <span className="ml-2 text-xs text-muted-foreground">· consulte os restantes dias na edição</span>}</h3>
                {!turnSlots.length&&<Button variant="outline" size="sm" onClick={()=>setTemplateOpen(true)} disabled={savingSlot||!online} className="min-h-11 gap-2"><Wand2 className="h-4 w-4"/> Configurar semana</Button>}
              </div>

              {templateOpen&&!turnSlots.length&&<TurnoTemplateForm
                turno={activeTurno}
                config={template}
                onConfigChange={config=>setTemplate(v=>({...v,...config}))}
                dias={template.dias}
                onDiasChange={dias=>setTemplate(v=>({...v,dias}))}
                diasMode="dias"
                note="Aplique apenas a um turno ainda sem tempos. Os horários existentes não serão substituídos."
                submitLabel="Guardar estrutura do turno"
                submitting={savingSlot}
                disabled={!online}
                onSubmit={result=>void handleAutoGenerate(result.items)}
              />}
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

      <div className="mt-4 flex justify-end"><Button type="button" tone="gold" className="min-h-11" onClick={onComplete} disabled={loading||loadError||savingSlot||!online||!turnSlots.some(s=>!s.is_intervalo)}>Concluir configuração</Button></div>
      </>}
      {(advancedOpen||standaloneEditor) && <Dialog open={advancedOpen||standaloneEditor} onOpenChange={open=>{if(!open)void closeAdvanced()}}>
        <DialogContent closeButton={false} onInteractOutside={e=>e.preventDefault()} className="flex max-h-[86vh] w-[92vw] max-w-6xl flex-col gap-0 overflow-hidden rounded-xl bg-card p-0">
          <DialogHeader className="shrink-0 border-b border-border p-4 text-left"><div className="flex justify-between items-center gap-3"><div><DialogTitle>Editar tempos por dia</DialogTitle><DialogDescription>Altere os tempos e intervalos da estrutura semanal. As alterações só são enviadas ao guardar.</DialogDescription></div><Button variant="outline" className="min-h-11" disabled={savingSlot} onClick={()=>void closeAdvanced()}>Fechar</Button></div></DialogHeader>
          <div className="min-h-0 overflow-y-auto p-4">
            {advancedError&&<p role="alert" className="mb-3 rounded-xl border border-destructive/30 p-3 text-sm text-destructive">{advancedError}</p>}
            {!advancedOpen ? (
              <div className="space-y-2 text-sm">
                {loadError ? <><p role="alert">{loadMessage}</p><Button variant="outline" onClick={()=>void fetchSlots().catch(()=>{})}>Tentar novamente</Button></> : <p role="status">{online?"A carregar tempos…":"Sem ligação."}</p>}
              </div>
            ) : <fieldset disabled={savingSlot} aria-busy={savingSlot}><SlotsConfig value={advancedSlots} onChange={setAdvancedSlots} onSave={saveAdvanced} initialTurno={activeTurno} initialDay={initialDay} initialSlotId={initialSlotId} persistedIds={new Set(slots.map(s=>s.id))}/></fieldset>}
          </div>
        </DialogContent>
      </Dialog>}
    </div>
  );
}

