"use client";

import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertCircle, Archive, ArrowLeft, ArrowRight, Loader2, RotateCcw, X } from "lucide-react";

type Pair = { left_id: string; right_id: string; left_nome: string | null; right_nome: string | null; left_processo: string | null; right_processo: string | null };
type Archived = { archive_id: string; source_nome: string | null; source_processo: string | null; canonical_nome: string | null; canonical_processo: string | null };
type Preview = { source_id: string; canonical_id: string; identity_compatible: boolean; archive_allowed: boolean; dependencies: string[]; source_matriculas: number; canonical_matriculas: number; source_notas: number; canonical_notas: number; source_pagamentos: number; canonical_pagamentos: number; source_documentos: number; canonical_documentos: number };
type Selection = { sourceId: string; canonicalId: string; sourceProcess: string | null; canonicalProcess: string | null };
type Mode = "list" | "archived";

const secondary = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50";
const primary = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50";
const endpoint = "/api/secretaria/alunos/reconciliacao";
const process = (value: string | null) => value ?? "Sem processo";

export default function StudentIdentityReviewModal({ escolaId, onClose, onChanged }: { escolaId?: string | null; onClose: () => void; onChanged: () => void }) {
  const [mode, setMode] = useState<Mode>("list");
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [archives, setArchives] = useState<Archived[]>([]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [restore, setRestore] = useState<Archived | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [cursor, setCursor] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [revision, setRevision] = useState(0);
  const [listBusy, setListBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingOperation = useRef<{ fingerprint: string; id: string } | null>(null);
  const mutationInFlight = useRef(false);

  function url(params: Record<string,string>) {
    const q = new URLSearchParams(params);
    if (escolaId) q.set("escolaId", escolaId);
    return endpoint + "?" + q.toString();
  }

  useEffect(() => {
    const controller = new AbortController();
    setListBusy(true); setError(null); setPairs([]); setArchives([]); setHasMore(false);
    const params: Record<string,string> = { action: mode };
    if (cursor) {
      if (mode === "list") [params.afterLeft, params.afterRight] = cursor.split(",");
      else params.after = cursor;
    }
    void (async () => {
      try {
        const res = await fetch(url(params), { cache:"no-store", signal:controller.signal });
        const data = await res.json();
        if (!res.ok || !data.ok || !Array.isArray(data.items)) throw new Error(data.error ?? "Não foi possível carregar a revisão.");
        if (controller.signal.aborted) return;
        if (mode === "list") setPairs(data.items); else setArchives(data.items);
        setHasMore(data.hasMore === true);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Falha de ligação.");
      } finally { if (!controller.signal.aborted) setListBusy(false); }
    })();
    return () => controller.abort();
    // URL is derived solely from the tenant and the parameters above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [escolaId, mode, cursor, revision]);

  useEffect(() => {
    setPreview(null);
    if (!selection) { setPreviewBusy(false); return; }
    const controller = new AbortController();
    setPreviewBusy(true); setError(null);
    void (async () => {
      try {
        const res = await fetch(url({action:"preview",sourceId:selection.sourceId,canonicalId:selection.canonicalId}), {cache:"no-store",signal:controller.signal});
        const data = await res.json();
        if (!res.ok || !data.ok || !data.preview) throw new Error(data.error ?? "Não foi possível comparar os processos.");
        if (!controller.signal.aborted) setPreview(data.preview);
      } catch(err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Falha de ligação.");
      } finally { if (!controller.signal.aborted) setPreviewBusy(false); }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [escolaId, selection, revision]);

  const clearSelection = () => { setSelection(null); setRestore(null); setPreview(null); setReason(""); setConfirmed(false); setError(null); pendingOperation.current = null; };
  const changeMode = (next: Mode) => { if (next === mode || mutating) return; clearSelection(); setCursor(""); setHistory([]); setMode(next); };
  function selectPair(pair: Pair, keepRight: boolean) {
    clearSelection();
    setSelection(keepRight
      ? {sourceId:pair.left_id,canonicalId:pair.right_id,sourceProcess:pair.left_processo,canonicalProcess:pair.right_processo}
      : {sourceId:pair.right_id,canonicalId:pair.left_id,sourceProcess:pair.right_processo,canonicalProcess:pair.left_processo});
  }
  function nextPage() {
    const lastPair = pairs[pairs.length-1], lastArchive = archives[archives.length-1];
    const next = mode === "list" ? lastPair && lastPair.left_id+","+lastPair.right_id : lastArchive?.archive_id;
    if (!next) return;
    clearSelection(); setHistory(h => [...h,cursor]); setCursor(next);
  }
  function previousPage() {
    if (!history.length) return;
    clearSelection(); setCursor(history[history.length-1]!); setHistory(h => h.slice(0,-1));
  }
  async function submit() {
    if (mutationInFlight.current || !confirmed || reason.trim().length < 10 || reason.trim().length > 500) return;
    if (!restore && (!selection || !preview?.archive_allowed || preview.source_id !== selection.sourceId || preview.canonical_id !== selection.canonicalId)) return;
    const payload = restore ? {action:"restore",archiveId:restore.archive_id,reason:reason.trim()} : {action:"archive",sourceId:selection!.sourceId,canonicalId:selection!.canonicalId,reason:reason.trim()};
    const fingerprint = JSON.stringify(payload);
    let operation = pendingOperation.current;
    if (!operation || operation.fingerprint !== fingerprint) {
      operation = {fingerprint,id:crypto.randomUUID()};
      pendingOperation.current = operation;
    }
    mutationInFlight.current = true;
    setMutating(true); setError(null);
    try {
      const res = await fetch(url({}), {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...payload,operationId:operation.id}),cache:"no-store"});
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error ?? "A operação não foi confirmada.");
      clearSelection(); setCursor(""); setHistory([]); setRevision(v=>v+1); onChanged();
    } catch(err) { setError(err instanceof Error ? err.message : "Falha de ligação. Tente novamente."); }
    finally { mutationInFlight.current = false; setMutating(false); }
  }
  return (
    <Dialog.Root open onOpenChange={open=>{if(!open&&!mutating) onClose();}}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-black/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[81] flex max-h-[85dvh] w-[calc(100%-1.5rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border bg-card text-foreground shadow-sm focus:outline-none">
          <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
            <div><Dialog.Title className="text-lg font-semibold text-klasse-green">Reconciliação de alunos</Dialog.Title><Dialog.Description className="mt-1 text-sm text-muted-foreground">Compare processos antes de arquivar.</Dialog.Description></div>
            <Dialog.Close asChild><button type="button" aria-label="Fechar" disabled={mutating} className={secondary}><X size={16}/><span className="hidden sm:inline">Fechar</span></button></Dialog.Close>
          </header>
          <div className="overflow-y-auto px-5 py-4 space-y-4">
            <div className="flex gap-2" role="group" aria-label="Estado dos processos">
              <button type="button" aria-pressed={mode==="list"} className={mode==="list"?primary:secondary} disabled={mutating} onClick={()=>changeMode("list")}>Para rever</button>
              <button type="button" aria-pressed={mode==="archived"} className={mode==="archived"?primary:secondary} disabled={mutating} onClick={()=>changeMode("archived")}>Arquivados</button>
            </div>
            {error && <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-500/30 p-3 text-sm"><AlertCircle size={16} className="mt-0.5 shrink-0 text-red-600"/><div className="flex-1">{error}</div><button type="button" className={secondary} disabled={mutating} onClick={()=>setRevision(v=>v+1)}>Actualizar</button></div>}
            {listBusy ? <div role="status" className="flex justify-center py-8"><Loader2 size={20} className="animate-spin text-muted-foreground" /></div> : (
              <>
                {mode==="list" && !pairs.length && !error && <p className="py-4 text-center text-sm text-muted-foreground">Nenhuma identidade em conflito nesta página.</p>}
                {mode==="archived" && !archives.length && !error && <p className="py-4 text-center text-sm text-muted-foreground">Nenhum processo reconciliado nesta página.</p>}
                {mode==="list" && pairs.map(p=><div key={p.left_id+p.right_id} className="rounded-xl border border-border p-3 space-y-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div><p className="text-sm font-semibold">{p.left_nome??"—"}</p><p className="text-xs font-mono text-muted-foreground">{process(p.left_processo)}</p><button type="button" className={secondary+" mt-2 w-full"} disabled={mutating} onClick={()=>selectPair(p,false)}>Manter {process(p.left_processo)}</button></div>
                    <div><p className="text-sm font-semibold">{p.right_nome??"—"}</p><p className="text-xs font-mono text-muted-foreground">{process(p.right_processo)}</p><button type="button" className={secondary+" mt-2 w-full"} disabled={mutating} onClick={()=>selectPair(p,true)}>Manter {process(p.right_processo)}</button></div>
                  </div>
                </div>)}
                {mode==="archived" && archives.map(a=><div key={a.archive_id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3">
                  <div className="text-sm"><p className="font-semibold">{a.source_nome??"—"} · {process(a.source_processo)}</p><p className="text-muted-foreground">Principal: {process(a.canonical_processo)}</p></div>
                  <button type="button" className={secondary} disabled={mutating} onClick={()=>{clearSelection();setRestore(a);}}><RotateCcw size={16}/> Rever restauro</button>
                </div>)}
                <div className="flex justify-between"><button type="button" className={secondary} disabled={!history.length||mutating} onClick={previousPage}><ArrowLeft size={16}/> Anterior</button><button type="button" className={secondary} disabled={!hasMore||mutating} onClick={nextPage}>Seguinte <ArrowRight size={16}/></button></div>
              </>
            )}
            {(selection || restore) && <section className="rounded-xl border border-border p-4 space-y-3">
              <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">{selection?`Manter ${process(selection.canonicalProcess)} · Rever ${process(selection.sourceProcess)}`:`Restaurar ${process(restore!.source_processo)}`}</h3><button type="button" className={secondary} disabled={mutating} onClick={clearSelection}>Cancelar</button></div>
              {previewBusy && <div role="status" className="flex items-center gap-2 text-sm"><Loader2 size={16} className="animate-spin"/> A comparar vínculos…</div>}
              {selection && preview && <><table className="w-full text-left text-sm"><thead className="text-muted-foreground"><tr><th className="py-1">Vínculos</th><th>Duplicado</th><th>Principal</th></tr></thead><tbody>{([["Matrículas",preview.source_matriculas,preview.canonical_matriculas],["Notas",preview.source_notas,preview.canonical_notas],["Pagamentos",preview.source_pagamentos,preview.canonical_pagamentos],["Documentos",preview.source_documentos,preview.canonical_documentos]] as const).map(([label,a,b])=><tr key={label} className="border-t border-border"><td className="py-2">{label}</td><td>{a}</td><td>{b}</td></tr>)}</tbody></table>
                {!preview.archive_allowed && <p role="status" className="flex gap-2 text-sm text-muted-foreground"><AlertCircle size={16} className="shrink-0 text-amber-600"/>{!preview.identity_compatible?"Os dados de identidade não permitem arquivamento seguro. Confirme os documentos.":"Existem vínculos que precisam de reconciliação manual. Nenhum dado será eliminado."}</p>}
              </>}
              {(restore || (preview?.archive_allowed && preview.source_id===selection?.sourceId)) && <>
                <label className="block text-sm font-medium">Motivo<textarea value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false);}} disabled={mutating} maxLength={500} rows={2} className="mt-1 block w-full rounded-xl border border-border bg-background p-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20" placeholder="Descreva a confirmação efectuada." /></label>
                <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={mutating}/>{restore?"Confirmo o restauro deste processo.":"Confirmei os documentos e o processo principal."}</label>
                <button type="button" className={primary} disabled={mutating||!confirmed||reason.trim().length<10} onClick={()=>void submit()}>{mutating?<Loader2 size={16} className="animate-spin"/>:restore?<RotateCcw size={16}/>:<Archive size={16}/>} {restore?"Restaurar processo":"Arquivar duplicado"}</button>
              </>}
            </section>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
