"use client";
import { useEffect, useId, useRef, useState } from "react";
import { ModalShell } from "@/components/ui/ModalShell";
import { REJECTION_REASONS, rejectionMessage, type RejectionReasonId } from "@/lib/financeiro/receiving-experience";

type Props = {reason:RejectionReasonId|"";details:string;onReasonChange:(value:RejectionReasonId|"")=>void;onDetailsChange:(value:string)=>void;disabled?:boolean};
/** Controlled fields only: the existing guarded validation flow owns the mutation. */
export function ReceivingRejectionFields({reason,details,onReasonChange,onDetailsChange,disabled=false}:Props) {
  const id=useId();
  const max=reason==="other"?500:Math.max(0,500-(REJECTION_REASONS.find(item=>item.id===reason)?.label.length??0)-3);
  return <fieldset disabled={disabled} className="space-y-3">
    <legend className="mb-2 text-sm font-semibold text-foreground">Motivo da rejeição</legend>
    <div className="space-y-2">
      {REJECTION_REASONS.map(item=><label key={item.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 text-sm">
        <input type="radio" name={id} value={item.id} checked={reason===item.id} onChange={()=>onReasonChange(item.id)} className="h-4 w-4 accent-klasse-gold"/>
        {item.label}
      </label>)}
    </div>
    <label htmlFor={id+"-details"} className="block text-sm font-medium text-foreground">{reason==="other"?"Descreve o motivo":"Observação (opcional)"}</label>
    <textarea id={id+"-details"} value={details} onChange={e=>onDetailsChange(e.target.value)} maxLength={max} required={reason==="other"} rows={3} className="w-full rounded-xl border border-border bg-background p-3 text-sm text-foreground focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20" />
    <p className="text-xs text-muted-foreground">O motivo será apresentado ao aluno.</p>
    {reason && details.trim() && !rejectionMessage(reason,details) && <p role="alert" className="text-xs text-destructive">Reduz a observação para continuar.</p>}
  </fieldset>;
}

/** One dialog per workspace; closing/unmounting never submits a rejection. */
export function useReceivingRejection() {
  const pending=useRef<((message:string|null)=>void)|null>(null);
  const [open,setOpen]=useState(false);
  const [reason,setReason]=useState<RejectionReasonId|"">("");
  const [details,setDetails]=useState("");
  const close=(message:string|null)=>{
    const resolve=pending.current;
    pending.current=null;
    setOpen(false);
    resolve?.(message);
  };
  useEffect(()=>()=>{const resolve=pending.current;pending.current=null;resolve?.(null)},[]);
  const ask=():Promise<string|null>=>{
    if(pending.current)return Promise.resolve(null);
    setReason("");setDetails("");setOpen(true);
    return new Promise(resolve=>{pending.current=resolve});
  };
  const message=rejectionMessage(reason,details);
  return {ask,dialog:<ModalShell open={open} title="Rejeitar comprovativo" onClose={()=>close(null)} footer={
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" onClick={()=>close(null)} className="min-h-11 rounded-xl border border-border px-3 text-sm font-semibold">Cancelar</button>
      <button type="button" onClick={()=>{if(message)close(message)}} disabled={!message} className="min-h-11 rounded-xl bg-destructive px-3 text-sm font-semibold text-destructive-foreground disabled:opacity-50">Confirmar rejeição</button>
    </div>
  }><ReceivingRejectionFields reason={reason} details={details} onReasonChange={setReason} onDetailsChange={setDetails}/></ModalShell>};
}
