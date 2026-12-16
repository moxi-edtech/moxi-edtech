"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";

interface Sala {
  id: string;
  nome: string;
  tipo: string | null;
  capacidade: number | null;
}

interface StepSalasProps {
  escolaId: string;
  onComplete: () => void;
  onBusyChange?: (busy:boolean)=>void;
}

export function StepSalas({ escolaId, onComplete, onBusyChange }: StepSalasProps) {
  const { online } = useOfflineStatus();
  const confirm = useConfirm();
  const mutation = useRef(false);
  const [loadError, setLoadError] = useState(false);
  const [salas, setSalas] = useState<Sala[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [nome, setNome] = useState("");
  const [capacidade, setCapacidade] = useState("");
  const { success, error } = useToast();

  const fetchSalas = useCallback(async (signal?: AbortSignal): Promise<Sala[]> => {
    setLoading(true); setLoadError(false);
    try {
      const res = await fetch(`/api/escolas/${escolaId}/salas`, {cache:"no-store",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)});
      const json = await res.json();
      if (!res.ok || !json.ok || !Array.isArray(json.items)) throw new Error("Falha ao consultar salas.");
      if (!signal?.aborted) setSalas(json.items);
      return json.items;
    } catch (e) {
      if (!signal?.aborted) setLoadError(true);
      throw e;
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  },[escolaId]);

  useEffect(() => {
    const controller=new AbortController();
    void fetchSalas(controller.signal).catch(()=>{});
    return ()=>controller.abort();
  }, [fetchSalas]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nome.trim().length < 2 || mutation.current || saving || loading || loadError || !online) return;
    if (capacidade && (!Number.isInteger(Number(capacidade)) || Number(capacidade) < 1)) { error("Informe uma capacidade válida."); return; }
    mutation.current = true;

    setSaving(true); onBusyChange?.(true);
    try {
      const res = await fetch(`/api/escolas/${escolaId}/salas`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nome: nome.trim(),
          capacidade: capacidade ? parseInt(capacidade) : null,
          tipo: "sala",
        }),
      });
      const json = await res.json();
      if (res.ok && json.ok && json.item) {
        const actual=await fetchSalas();
        if(!actual.some(room=>room.id===json.item.id&&room.nome===nome.trim()&&room.capacidade===(capacidade?Number(capacidade):null))){setLoadError(true);throw new Error("A sala não foi confirmada. Actualize antes de repetir.");}
        setNome("");
        setCapacidade("");
        success("Sala adicionada!");
      } else {
        error(json.error || "Falha ao adicionar sala.");
      }
    } catch (e) {
      error(e instanceof Error?e.message:"Não foi possível confirmar a operação.");
    } finally {
      mutation.current = false; setSaving(false); onBusyChange?.(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (mutation.current || saving || loading || loadError || !online) return;
    mutation.current = true;
    setSaving(true); onBusyChange?.(true);

    try {
      if (!(await confirm({ title: "Remover sala?", message: "A remoção pode afectar os horários que utilizam esta sala.", confirmLabel: "Remover sala", variant: "danger" }))) return;
      const res = await fetch(`/api/escolas/${escolaId}/salas?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        const actual=await fetchSalas();
        if(actual.some(room=>room.id===id)){setLoadError(true);throw new Error("A remoção não foi confirmada. Actualize antes de repetir.");}
        success("Sala removida.");
      } else {
        error(json.error || "Falha ao remover sala.");
      }
    } catch (e) {
      error(e instanceof Error?e.message:"Não foi possível confirmar a operação.");
    } finally { mutation.current = false; setSaving(false); onBusyChange?.(false); }
  };

  return (
    <section className="space-y-4">
      <div><h2 className="text-base font-semibold text-foreground">Salas</h2><p className="text-sm text-muted-foreground">As salas são opcionais.</p></div>
      {!online && <p role="status" className="rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground">Sem ligação. A gestão de salas requer internet.</p>}
      <form onSubmit={handleAdd} className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-[1fr_8rem_auto] sm:items-end">
        <label className="text-sm font-medium">Nome da sala<input type="text" required disabled={saving} value={nome} onChange={e=>setNome(e.target.value)} placeholder="Ex.: Sala 01" className="mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></label>
        <label className="text-sm font-medium">Capacidade<input type="number" min={1} step={1} disabled={saving} value={capacidade} onChange={e=>setCapacidade(e.target.value)} placeholder="Opcional" className="mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm"/></label>
        <Button type="submit" tone="gold" disabled={loading||loadError||!online||nome.trim().length<2} loading={saving}><Plus size={16}/> Adicionar sala</Button>
      </form>
      <div className="rounded-xl border border-border bg-card">
        <h3 className="border-b border-border px-4 py-3 text-sm font-semibold">Salas registadas {!loading&&!loadError&&"("+salas.length++")"}</h3>
        {loading ? <p role="status" className="p-4 text-sm text-muted-foreground">A carregar salas…</p> : loadError ? <div role="alert" className="p-4 text-sm">Não foi possível consultar as salas. <button type="button" onClick={()=>void fetchSalas().catch(()=>{})} className="font-medium underline">Tentar novamente</button></div> : salas.length===0 ? <p className="p-4 text-sm text-muted-foreground">Nenhuma sala registada.</p> : <ul className="divide-y divide-border">{salas.map(sala=><li key={sala.id} className="flex items-center justify-between gap-3 px-4 py-3"><div className="min-w-0"><p className="break-words text-sm font-medium">{sala.nome}</p>{sala.capacidade!=null&&<p className="text-xs text-muted-foreground">{sala.capacidade} lugares</p>}</div><button type="button" disabled={saving||!online} onClick={()=>void handleDelete(sala.id)} className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-border px-3 py-2 text-xs text-destructive disabled:opacity-50"><Trash2 size={16}/> Remover</button></li>)}</ul>}
      </div>
      <div className="flex justify-end"><Button type="button" variant="outline" disabled={saving} onClick={onComplete}>Voltar aos tempos</Button></div>
    </section>
  );
}
